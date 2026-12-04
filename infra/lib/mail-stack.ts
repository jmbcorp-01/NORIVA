import * as path from "node:path";
import {
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_route53 as route53,
  aws_s3 as s3,
  aws_ses as ses,
  aws_ses_actions as actions,
  custom_resources as cr,
} from "aws-cdk-lib";
import type { Construct } from "constructs";

export type MailProps = StackProps & {
  domain: string;
  /** 받은 메일을 넘겨 줄 주소 (대표 메일). 쉼표로 여러 개 */
  forwardTo: string;
  /** 받는 주소의 앞부분들. 기본 support */
  mailboxes?: string[];
  /** SES에 이 도메인 인증이 이미 있으면 true (다른 서비스가 이미 만들어 둔 경우). 없으면 여기서 만들어요 */
  identityExists?: boolean;
  /** 이 리전에 이미 켜져 있는 받기 규칙 묶음 이름. 있으면 거기에 규칙만 더하고, 없으면 새로 만들어 켜요 */
  activeRuleSet?: string;
};

/**
 * 고객센터 메일 (docs/support-mail.md)
 *  support@도메인 으로 온 메일 → SES(서울)가 받아 S3에 보관 → Lambda가 대표 메일로 넘겨요.
 *  사이트 스택과 따로 두어서, 이 스택을 고치거나 지워도 사이트와 비밀 값에는 영향이 없어요.
 */
export class NorivaMailStack extends Stack {
  constructor(scope: Construct, id: string, props: MailProps) {
    super(scope, id, props);
    const { domain } = props;
    const boxes = (props.mailboxes?.length ? props.mailboxes : ["support"]).map((b) => `${b}@${domain}`);
    const forwardFrom = boxes[0];
    const zone = route53.HostedZone.fromLookup(this, "Zone", { domainName: domain });

    // 1) 도메인 인증 (DKIM 레코드를 Route 53에 자동으로 넣어요). 이미 있으면 건드리지 않아요
    if (!props.identityExists) {
      new ses.EmailIdentity(this, "Identity", { identity: ses.Identity.publicHostedZone(zone) });
    }

    // SES가 처음(샌드박스)이면 확인된 주소로만 보낼 수 있어요. 대표 메일을 확인 대상으로 넣어 두면
    // AWS가 확인 메일을 보내고, 링크를 한 번 누르면 넘기기가 바로 돼요 (정식 승인 전에도)
    props.forwardTo
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .forEach((addr, i) => new ses.EmailIdentity(this, `ForwardTo${i}`, { identity: ses.Identity.email(addr) }));

    // 2) 받은 메일 보관함. 180일 뒤 자동으로 지워요
    const bucket = new s3.Bucket(this, "Inbox", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(180) }],
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const prefix = "inbox/";

    // 3) 넘겨 주는 함수
    const fn = new lambda.Function(this, "Forward", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "..", "lambda", "mail-forward")),
      timeout: Duration.seconds(30),
      memorySize: 512,
      environment: { BUCKET: bucket.bucketName, PREFIX: prefix, FORWARD_TO: props.forwardTo, FORWARD_FROM: forwardFrom },
    });
    bucket.grantRead(fn, `${prefix}*`);
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: [`arn:aws:ses:${this.region}:${this.account}:identity/*`],
      }),
    );

    // 4) 받기 규칙: 보관 → 넘기기. 스팸·바이러스 검사를 켜요
    const ruleSet = props.activeRuleSet
      ? ses.ReceiptRuleSet.fromReceiptRuleSetName(this, "RuleSet", props.activeRuleSet)
      : new ses.ReceiptRuleSet(this, "RuleSet", { receiptRuleSetName: "noriva-mail" });
    ruleSet.addRule("Support", {
      recipients: boxes,
      scanEnabled: true,
      tlsPolicy: ses.TlsPolicy.OPTIONAL,
      actions: [
        new actions.S3({ bucket, objectKeyPrefix: prefix }),
        new actions.Lambda({ function: fn, invocationType: actions.LambdaInvocationType.EVENT }),
      ],
    });

    // 리전마다 켜진 규칙 묶음은 하나뿐이라, 새로 만든 경우에만 켜요 (이미 켜진 묶음이 있으면 activeRuleSet을 주세요)
    if (!props.activeRuleSet) {
      const call = {
        service: "SES",
        action: "setActiveReceiptRuleSet",
        parameters: { RuleSetName: "noriva-mail" },
        physicalResourceId: cr.PhysicalResourceId.of("noriva-mail-active"),
      };
      const activate = new cr.AwsCustomResource(this, "Activate", {
        onCreate: call,
        onUpdate: call,
        onDelete: { service: "SES", action: "setActiveReceiptRuleSet", parameters: {} },
        policy: cr.AwsCustomResourcePolicy.fromStatements([
          new iam.PolicyStatement({ actions: ["ses:SetActiveReceiptRuleSet"], resources: ["*"] }),
        ]),
        installLatestAwsSdk: false,
      });
      activate.node.addDependency(ruleSet);
    }

    // 5) 이 도메인으로 오는 메일을 SES(이 리전)로 보내는 MX 레코드
    new route53.MxRecord(this, "Mx", {
      zone,
      values: [{ priority: 10, hostName: `inbound-smtp.${this.region}.amazonaws.com` }],
    });
  }
}
