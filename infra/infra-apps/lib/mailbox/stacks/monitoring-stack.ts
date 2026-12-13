import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import {
  Alarm,
  ComparisonOperator,
  Dashboard,
  GraphWidget,
  type IMetric,
  Metric,
  TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';

const sesRate = (metricName: string) =>
  new Metric({
    namespace: 'AWS/SES',
    metricName,
    statistic: 'Maximum',
    period: Duration.hours(1),
  });

export type MonitoringStackProps = StackProps & {
  /** Functions to watch, by a short name. */
  functions: Record<string, IFunction>;
  /** Dead-letter queues to watch, by a short name. Anything in one is a mail that was not handled. */
  deadLetterQueues: Record<string, IQueue>;
  alertEmail?: string | undefined;
  /** A monthly cost budget in USD. Alerts at 80% (actual) and 100% (forecast). */
  monthlyBudgetUsd?: number | undefined;
};

/** Where problems surface: an alarm topic, alarms on the failure points, and one dashboard. */
export class MonitoringStack extends Stack {
  readonly alarmTopic: Topic;

  constructor(
    scope: Construct,
    id: string,
    { functions, deadLetterQueues, alertEmail, monthlyBudgetUsd, ...props }: MonitoringStackProps,
  ) {
    super(scope, id, props);

    this.alarmTopic = new Topic(this, 'Alarms');
    if (alertEmail) this.alarmTopic.addSubscription(new EmailSubscription(alertEmail));
    const action = new SnsAction(this.alarmTopic);

    const alarm = (
      name: string,
      metric: IMetric,
      options: { threshold: number; description: string; operator?: ComparisonOperator },
    ) => {
      const created = new Alarm(this, name, {
        metric,
        threshold: options.threshold,
        evaluationPeriods: 1,
        comparisonOperator:
          options.operator ?? ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
        alarmDescription: options.description,
      });
      created.addAlarmAction(action);
      return created;
    };

    // A message in a dead-letter queue is a mail or an event that failed five times.
    for (const [name, queue] of Object.entries(deadLetterQueues)) {
      alarm(
        `${name}DeadLetters`,
        queue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
        {
          threshold: 1,
          description: `${name}: messages are stuck in the dead-letter queue (docs/ops/runbook.md)`,
        },
      );
    }

    for (const [name, fn] of Object.entries(functions)) {
      alarm(`${name}Errors`, fn.metricErrors({ period: Duration.minutes(5) }), {
        threshold: 1,
        description: `${name}: the Lambda is failing`,
      });
    }

    // SES pauses an account whose bounce rate reaches 10% or complaint rate 0.5%: warn at half.
    alarm('SesBounceRate', sesRate('Reputation.BounceRate'), {
      threshold: 0.05,
      description: 'The SES bounce rate is half-way to the point where SES pauses sending',
    });
    alarm('SesComplaintRate', sesRate('Reputation.ComplaintRate'), {
      threshold: 0.0025,
      description: 'The SES complaint rate is half-way to the point where SES pauses sending',
    });

    const dashboard = new Dashboard(this, 'Dashboard', { dashboardName: `${this.stackName}` });
    dashboard.addWidgets(
      new GraphWidget({
        title: 'Lambda errors',
        left: Object.entries(functions).map(([name, fn]) =>
          fn.metricErrors({ label: name, period: Duration.minutes(5) }),
        ),
      }),
      new GraphWidget({
        title: 'Lambda duration (p95)',
        left: Object.entries(functions).map(([name, fn]) =>
          fn.metricDuration({ label: name, statistic: 'p95', period: Duration.minutes(5) }),
        ),
      }),
      new GraphWidget({
        title: 'Dead-letter queues',
        left: Object.entries(deadLetterQueues).map(([name, queue]) =>
          queue.metricApproximateNumberOfMessagesVisible({
            label: name,
            period: Duration.minutes(5),
          }),
        ),
      }),
      new GraphWidget({
        title: 'SES reputation',
        left: [sesRate('Reputation.BounceRate'), sesRate('Reputation.ComplaintRate')],
      }),
    );

    if (monthlyBudgetUsd && alertEmail) {
      const subscribers = [{ subscriptionType: 'EMAIL', address: alertEmail }];
      new CfnBudget(this, 'Budget', {
        budget: {
          budgetType: 'COST',
          timeUnit: 'MONTHLY',
          budgetLimit: { amount: monthlyBudgetUsd, unit: 'USD' },
        },
        notificationsWithSubscribers: [
          {
            notification: {
              notificationType: 'ACTUAL',
              comparisonOperator: 'GREATER_THAN',
              threshold: 80,
              thresholdType: 'PERCENTAGE',
            },
            subscribers,
          },
          {
            notification: {
              notificationType: 'FORECASTED',
              comparisonOperator: 'GREATER_THAN',
              threshold: 100,
              thresholdType: 'PERCENTAGE',
            },
            subscribers,
          },
        ],
      });
    }
  }
}
