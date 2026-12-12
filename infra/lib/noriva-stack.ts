import * as path from "node:path";
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  TimeZone,
  Token,
  type StackProps,
  aws_applicationautoscaling as appscaling,
  aws_certificatemanager as acm,
  aws_cloudwatch as cloudwatch,
  aws_cloudwatch_actions as cwActions,
  aws_iam as iam,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_ec2 as ec2,
  aws_ecs as ecs,
  aws_elasticloadbalancingv2 as elbv2,
  aws_logs as logs,
  aws_rds as rds,
  aws_route53 as route53,
  aws_route53_targets as targets,
  aws_s3 as s3,
  aws_scheduler as scheduler,
  aws_scheduler_targets as schedulerTargets,
  aws_secretsmanager as secretsmanager,
  aws_sns as sns,
  aws_sns_subscriptions as subs,
  aws_sqs as sqs,
} from "aws-cdk-lib";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import type { Construct } from "constructs";

type Props = StackProps & {
  stage: string;
  /** 서비스 도메인 (예: k-noriva.com). Route 53에 호스팅 영역이 있어야 해요. 없으면 CloudFront 기본 주소로만 열려요. */
  domain?: string;
  /** 도메인 인증서 (CloudFront 규칙상 us-east-1에서 만들어요, NorivaCertStack) */
  certificate?: acm.ICertificate;
  /** 장애 알림을 받을 이메일 (-c alertEmail=...). 처음 한 번 AWS가 보내는 확인 메일의 링크를 눌러야 받아요. */
  alertEmail?: string;
};

/**
 * NORIVA 전체 인프라 (docs/05-technical-design.md 2절)
 *
 * 인터넷 → CloudFront → ALB → 웹(Next.js, Fargate) → RDS PostgreSQL (외부 접근 불가)
 *                                         └→ SQS → 제작 서버(Python, Fargate) → Claude, fal.ai
 * 이미지: S3 (비공개) → CloudFront
 *
 * 비용을 아끼려고 NAT 게이트웨이를 쓰지 않아요. 컨테이너는 공용 서브넷에서 공인 IP로 바깥 API를 부르고,
 * 보안 그룹으로 들어오는 연결을 막아요. DB는 인터넷 경로가 없는 격리 서브넷에 둬요.
 */
export class NorivaStack extends Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const prod = props.stage === "prod";
    const repoRoot = path.join(__dirname, "..", "..");

    /* ─── 네트워크 ─── */
    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "db", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    /* ─── DB ─── */
    const dbSg = new ec2.SecurityGroup(this, "DbSg", { vpc, description: "NORIVA RDS" });
    const db = new rds.DatabaseInstance(this, "Db", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, prod ? ec2.InstanceSize.SMALL : ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSg],
      databaseName: "noriva",
      credentials: rds.Credentials.fromGeneratedSecret("noriva"),
      allocatedStorage: 20,
      maxAllocatedStorage: 100,
      storageEncrypted: true,
      backupRetention: Duration.days(7),
      deletionProtection: prod,
      removalPolicy: prod ? RemovalPolicy.SNAPSHOT : RemovalPolicy.DESTROY,
      publiclyAccessible: false,
      multiAz: false,
    });

    /* ─── 이미지 저장소와 배포 ─── */
    const assets = new s3.Bucket(this, "Assets", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: prod,
      removalPolicy: prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !prod,
    });

    /* ─── 작업 큐 ─── */
    const dlq = new sqs.Queue(this, "JobsDlq", { retentionPeriod: Duration.days(14) });
    const queue = new sqs.Queue(this, "Jobs", {
      // 글 단계는 몇 분 걸릴 수 있어서 넉넉히
      visibilityTimeout: Duration.minutes(30),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
    });
    // 홍보 영상 작업 (docs/09-promo.md): 영상 합치기가 무거워서 따로 된 큐와 작업기가 맡아요
    const promoDlq = new sqs.Queue(this, "PromoJobsDlq", { retentionPeriod: Duration.days(14) });
    const promoQueue = new sqs.Queue(this, "PromoJobs", {
      visibilityTimeout: Duration.minutes(60),
      deadLetterQueue: { queue: promoDlq, maxReceiveCount: 3 },
    });

    /* ─── 비밀 값: 배포 뒤 콘솔에서 값을 채워요 (docs/aws-deploy.md) ─── */
    // 주의: 아래 설명(description)과 칸 목록(secretStringTemplate)은 절대 바꾸지 않아요.
    // 바꾸면 CloudFormation이 비밀 값을 빈 값으로 새로 만들어서 넣어 둔 키가 모두 지워져요 (2026-12-01에 실제로 일어남).
    // 새 키가 필요하면 여기 추가하지 말고, 코드에서는 없어도 되게 읽고(app-secrets.ts), 콘솔에서 '행 추가'로 넣어요.
    // 배포 작업(deploy.yml)도 이 비밀이 바뀌는 배포는 멈춰요.
    const appSecret = new secretsmanager.Secret(this, "AppSecret", {
      description: "NORIVA 앱 비밀 값: SESSION_SECRET, STUDIO_OWNER_EMAIL, STUDIO_OWNER_PASSWORD_HASH, ANTHROPIC_API_KEY, FAL_KEY, 독자 로그인 키",
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          STUDIO_OWNER_EMAIL: "",
          STUDIO_OWNER_PASSWORD_HASH: "",
          ANTHROPIC_API_KEY: "",
          FAL_KEY: "",
          // 독자 로그인 (docs/login-setup.md). 서비스 주소(APP_URL)는 배포할 때 자동으로 들어가요.
          KAKAO_CLIENT_ID: "",
          KAKAO_CLIENT_SECRET: "",
          NAVER_CLIENT_ID: "",
          NAVER_CLIENT_SECRET: "",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          APPLE_CLIENT_ID: "",
          APPLE_TEAM_ID: "",
          APPLE_KEY_ID: "",
          APPLE_PRIVATE_KEY: "",
          // 아래는 선택 값이에요. 비어 있거나 없어도 서버는 켜져요 (APP_SECRETS 묶음으로 읽어요, web/src/lib/app-secrets.ts)
          TOSS_CLIENT_KEY: "",
          TOSS_SECRET_KEY: "",
          SUPPORT_EMAIL: "",
          // 앱 결제·푸시 (app/README.md)
          APPLE_IAP_ISSUER_ID: "",
          APPLE_IAP_KEY_ID: "",
          APPLE_IAP_PRIVATE_KEY: "",
          APPLE_BUNDLE_ID: "",
          GOOGLE_PLAY_PACKAGE: "",
          GOOGLE_PLAY_SERVICE_ACCOUNT: "",
          GOOGLE_RTDN_TOKEN: "",
          FCM_SERVICE_ACCOUNT: "",
        }),
        generateStringKey: "SESSION_SECRET",
        passwordLength: 48,
        excludePunctuation: true,
      },
    });

    /* ─── 컨테이너 ─── */
    const cluster = new ecs.Cluster(this, "Cluster", { vpc, containerInsightsV2: ecs.ContainerInsights.DISABLED });
    // 작업 서버 이름을 고정해서 웹과 작업 서버가 서로 순환 참조 없이 가리킬 수 있게 해요
    const workerServiceName = `noriva-${props.stage}-worker`;
    const workerServiceArn = `arn:${this.partition}:ecs:${this.region}:${this.account}:service/${cluster.clusterName}/${workerServiceName}`;
    const promoServiceName = `noriva-${props.stage}-promo`;
    const promoServiceArn = `arn:${this.partition}:ecs:${this.region}:${this.account}:service/${cluster.clusterName}/${promoServiceName}`;
    const dbSecret = db.secret!;
    const dbEnvSecrets = {
      DB_HOST: ecs.Secret.fromSecretsManager(dbSecret, "host"),
      DB_PORT: ecs.Secret.fromSecretsManager(dbSecret, "port"),
      DB_NAME: ecs.Secret.fromSecretsManager(dbSecret, "dbname"),
      DB_USER: ecs.Secret.fromSecretsManager(dbSecret, "username"),
      DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, "password"),
    };
    // 접속 기록은 3개월 보관해야 해요 (통신비밀보호법). 실제 도메인으로 서비스하는 스택은 시험 단계라도 3개월로 둬요.
    const logRetention = prod || props.domain ? logs.RetentionDays.THREE_MONTHS : logs.RetentionDays.TWO_WEEKS;
    const webLogs = new logs.LogGroup(this, "WebLogs", { retention: logRetention, removalPolicy: prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY });

    // 웹 (독자 + 스튜디오)
    const webTask = new ecs.FargateTaskDefinition(this, "WebTask", {
      cpu: 512,
      memoryLimitMiB: 1024,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    const webContainer = webTask.addContainer("web", {
      image: ecs.ContainerImage.fromAsset(path.join(repoRoot, "web"), { platform: Platform.LINUX_ARM64 }),
      portMappings: [{ containerPort: 3000 }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "web", logGroup: webLogs }),
      environment: {
        NODE_ENV: "production",
        // Fargate는 HOSTNAME을 컨테이너 호스트 이름으로 바꿔 넣어요. Next 서버가 모든 주소(127.0.0.1 포함)에서 듣도록 고정해요.
        HOSTNAME: "0.0.0.0",
        DB_SSL: "true",
        SQS_QUEUE_URL: queue.queueUrl,
        AWS_REGION: this.region,
        ASSETS_BUCKET: assets.bucketName,
        // 작업을 넣을 때 꺼져 있는 작업 서버를 깨워요 (web/src/lib/queue.ts)
        WORKER_CLUSTER: cluster.clusterName,
        WORKER_SERVICE: workerServiceName,
        PROMO_QUEUE_URL: promoQueue.queueUrl,
        PROMO_WORKER_SERVICE: promoServiceName,
      },
      secrets: {
        ...dbEnvSecrets,
        SESSION_SECRET: ecs.Secret.fromSecretsManager(appSecret, "SESSION_SECRET"),
        STUDIO_OWNER_EMAIL: ecs.Secret.fromSecretsManager(appSecret, "STUDIO_OWNER_EMAIL"),
        STUDIO_OWNER_PASSWORD_HASH: ecs.Secret.fromSecretsManager(appSecret, "STUDIO_OWNER_PASSWORD_HASH"),
        // 비밀 값 JSON 전체. 위처럼 키를 하나씩 연결하면 그 키가 없을 때 서버가 켜지지 않아서,
        // 새 선택 설정(토스 키, 고객센터 이메일, 인앱결제 키 등)은 이 묶음에서 읽어요.
        APP_SECRETS: ecs.Secret.fromSecretsManager(appSecret),
        ...Object.fromEntries(
          ["KAKAO_CLIENT_ID", "KAKAO_CLIENT_SECRET", "NAVER_CLIENT_ID", "NAVER_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"].map((k) => [k, ecs.Secret.fromSecretsManager(appSecret, k)]),
        ),
      },
      healthCheck: {
        command: ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/health || exit 1"],
        interval: Duration.seconds(30),
        startPeriod: Duration.seconds(30),
      },
    });
    queue.grantSendMessages(webTask.taskRole);
    promoQueue.grantSendMessages(webTask.taskRole);
    assets.grantReadWrite(webTask.taskRole);
    webTask.addToTaskRolePolicy(
      new iam.PolicyStatement({ actions: ["ecs:DescribeServices", "ecs:UpdateService"], resources: [workerServiceArn, promoServiceArn] }),
    );

    const webSg = new ec2.SecurityGroup(this, "WebSg", { vpc, description: "NORIVA web tasks" });
    const web = new ecs.FargateService(this, "Web", {
      cluster,
      taskDefinition: webTask,
      desiredCount: 1,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [webSg],
      circuitBreaker: { rollback: true },
      minHealthyPercent: 100,
    });

    const albSg = new ec2.SecurityGroup(this, "AlbSg", { vpc, description: "NORIVA ALB" });
    const alb = new elbv2.ApplicationLoadBalancer(this, "Alb", { vpc, internetFacing: true, securityGroup: albSg });
    // CloudFront를 거친 요청만 받도록 CloudFront가 붙이는 헤더 값을 확인해요 (스택마다 고유한 값)
    const originVerify = `nv-${this.node.addr}`;
    const forbidden = elbv2.ListenerAction.fixedResponse(403, { contentType: "text/plain", messageBody: "forbidden" });
    const listener = alb.addListener("Http", { port: 80, defaultAction: forbidden });
    const domain = props.domain;
    const zone = domain ? route53.HostedZone.fromLookup(this, "Zone", { domainName: domain }) : undefined;
    // 웹 서버 묶음. 예전 배포와 같은 이름(Http/WebTargetGroup)을 유지해서 새로 만들어지지 않게 해요.
    const webTarget = new elbv2.ApplicationTargetGroup(listener, "WebTargetGroup", {
      vpc,
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [web],
      healthCheck: { path: "/api/health", healthyHttpCodes: "200" },
      deregistrationDelay: Duration.seconds(15),
    });
    const fromCloudFront = { priority: 1, conditions: [elbv2.ListenerCondition.httpHeader("x-noriva-origin", [originVerify])] };
    webSg.addIngressRule(albSg, ec2.Port.tcp(3000), "Load balancer to target");
    const cfPeer = cloudFrontPeer(this);
    // CloudFront → ALB 구간 암호화 (양자내성). 도메인이 있으면 origin.도메인 주소로 HTTPS 연결을 받아요.
    //   보안 정책 ...-Res-PQ-2025-09: TLS 1.3에서 X25519MLKEM768 같은 하이브리드 양자내성 키 교환을 쓰고,
    //   못 쓰는 상대는 기존 방식(TLS 1.2/1.3)으로 붙어요. 독자 기기 ↔ CloudFront 구간은 AWS가 이미 양자내성으로 열어 줘요.
    //   CloudFront는 독자가 보낸 Host(도메인, www.도메인)로 인증서를 확인하므로 세 이름을 모두 넣어요.
    const originHost = domain ? `origin.${domain}` : undefined;
    // CloudFront가 HTTPS 쪽으로 바꾸기 전에 인증서, 443 규칙, origin 주소가 먼저 준비되게 해요 (배포 중 끊김 방지)
    const originReady: Construct[] = [];
    if (domain && zone && originHost) {
      const originCert = new acm.Certificate(this, "OriginCert", {
        domainName: originHost,
        subjectAlternativeNames: [domain, `www.${domain}`],
        validation: acm.CertificateValidation.fromDns(zone),
      });
      const https = alb.addListener("Https", {
        port: 443,
        protocol: elbv2.ApplicationProtocol.HTTPS,
        certificates: [originCert],
        sslPolicy: elbv2.SslPolicy.TLS13_12_RES_PQ,
        defaultAction: forbidden,
        open: false, // 아무나 말고 CloudFront만 (아래 규칙)
      });
      https.addTargetGroups("WebTarget", { targetGroups: [webTarget], ...fromCloudFront });
      originReady.push(https);
      // CloudFront 주소 목록은 규칙 자리를 많이 차지해서(약 50개) 한 방화벽(보안 그룹)에 80·443을 함께 못 넣어요.
      // 443은 따로 만든 방화벽에 넣고 ALB에 함께 붙여요.
      const albHttpsSg = new ec2.SecurityGroup(this, "AlbHttpsSg", { vpc, description: "NORIVA ALB HTTPS from CloudFront", allowAllOutbound: false });
      albHttpsSg.addIngressRule(cfPeer, ec2.Port.tcp(443), "CloudFront only (HTTPS)");
      alb.addSecurityGroup(albHttpsSg);
      webSg.addIngressRule(albHttpsSg, ec2.Port.tcp(3000), "ALB (HTTPS) to web");
      originReady.push(albHttpsSg);
      const originRecord = new route53.ARecord(this, "OriginA", {
        zone,
        recordName: originHost,
        target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
      });
      originReady.push(originRecord);
    } else {
      listener.addTargetGroups("WebTarget", { targetGroups: [webTarget], ...fromCloudFront });
    }
    // 80번은 HTTPS로 옮긴 뒤에도 바로 닫지 않아요 (배포 도중 끊김 방지). 규칙이 없어서 403만 돌려줘요. 다음 배포 때 닫아요.
    albSg.addIngressRule(cfPeer, ec2.Port.tcp(80), "CloudFront only");
    dbSg.addIngressRule(webSg, ec2.Port.tcp(5432), "web to db");

    // 제작 서버 (작업 실행기)
    const workerTask = new ecs.FargateTaskDefinition(this, "WorkerTask", {
      cpu: 512,
      memoryLimitMiB: 2048,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    workerTask.addContainer("worker", {
      image: ecs.ContainerImage.fromAsset(path.join(repoRoot, "worker"), { platform: Platform.LINUX_ARM64 }),
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "worker", logRetention }),
      environment: {
        DB_SSL: "true",
        SQS_QUEUE_URL: queue.queueUrl,
        AWS_REGION: this.region,
        ASSETS_BUCKET: assets.bucketName,
        // 할 일이 없는 상태가 15분 이어지면 스스로 0대로 줄어요 (worker/noriva_worker/main.py)
        WORKER_IDLE_MINUTES: "15",
        ECS_CLUSTER: cluster.clusterName,
        ECS_SERVICE: workerServiceName,
        // 홍보 영상 작업은 아래 영상 전용 작업기가 맡아요
        WORKER_SKIP_JOB_TYPES: "promo_shots,promo_render",
      },
      secrets: {
        ...dbEnvSecrets,
        ANTHROPIC_API_KEY: ecs.Secret.fromSecretsManager(appSecret, "ANTHROPIC_API_KEY"),
        FAL_KEY: ecs.Secret.fromSecretsManager(appSecret, "FAL_KEY"),
      },
    });
    queue.grantConsumeMessages(workerTask.taskRole);
    assets.grantReadWrite(workerTask.taskRole);
    const workerSg = new ec2.SecurityGroup(this, "WorkerSg", { vpc, description: "NORIVA worker (outbound only)" });
    dbSg.addIngressRule(workerSg, ec2.Port.tcp(5432), "worker to db");
    workerTask.addToTaskRolePolicy(new iam.PolicyStatement({ actions: ["ecs:UpdateService"], resources: [workerServiceArn] }));
    // 대수는 템플릿에 적지 않아요. 웹이 깨우고(1대) 작업 서버가 스스로 끄기(0대) 때문에, 배포가 그 값을 덮어쓰면 안 돼요.
    const worker = new ecs.FargateService(this, "Worker", {
      cluster,
      serviceName: workerServiceName,
      taskDefinition: workerTask,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [workerSg],
      minHealthyPercent: 0,
      circuitBreaker: { rollback: true },
    });
    // 예비 장치: 대기열에 작업이 3분 넘게 남아 있으면 작업 서버를 1대로 켜요 (웹의 깨우기가 실패했을 때)
    const workerScaling = new appscaling.ScalableTarget(this, "WorkerScaling", {
      serviceNamespace: appscaling.ServiceNamespace.ECS,
      scalableDimension: "ecs:service:DesiredCount",
      resourceId: `service/${cluster.clusterName}/${worker.serviceName}`,
      minCapacity: 0,
      maxCapacity: 1,
    });
    const wake = new appscaling.StepScalingAction(this, "WorkerWake", {
      scalingTarget: workerScaling,
      adjustmentType: appscaling.AdjustmentType.EXACT_CAPACITY,
    });
    wake.addAdjustment({ lowerBound: 0, adjustment: 1 });
    new cloudwatch.Alarm(this, "WorkerBacklog", {
      metric: queue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(1), statistic: "Maximum" }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "NORIVA 작업 대기열에 작업이 남아 있어 작업 서버를 켜요",
    }).addAlarmAction(new cwActions.ApplicationScalingAction(wake));

    // 영상 전용 작업기 (홍보 영상): 같은 작업기 이미지, 더 큰 서버(1 vCPU / 3GB), 따로 된 큐. 할 일이 없으면 0대로 꺼져요.
    const promoTask = new ecs.FargateTaskDefinition(this, "PromoTask", {
      cpu: 1024,
      memoryLimitMiB: 3072,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    promoTask.addContainer("promo", {
      image: ecs.ContainerImage.fromAsset(path.join(repoRoot, "worker"), { platform: Platform.LINUX_ARM64 }),
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: "promo", logRetention }),
      environment: {
        DB_SSL: "true",
        SQS_QUEUE_URL: promoQueue.queueUrl,
        AWS_REGION: this.region,
        ASSETS_BUCKET: assets.bucketName,
        WORKER_IDLE_MINUTES: "10",
        ECS_CLUSTER: cluster.clusterName,
        ECS_SERVICE: promoServiceName,
        WORKER_JOB_TYPES: "promo_shots,promo_render",
      },
      secrets: {
        ...dbEnvSecrets,
        ANTHROPIC_API_KEY: ecs.Secret.fromSecretsManager(appSecret, "ANTHROPIC_API_KEY"),
        FAL_KEY: ecs.Secret.fromSecretsManager(appSecret, "FAL_KEY"),
        // ELEVENLABS_API_KEY 같은 선택 키는 묶음에서 읽어요 (없어도 작업기는 켜지고, 영상 만들기만 멈춰요)
        APP_SECRETS: ecs.Secret.fromSecretsManager(appSecret),
      },
    });
    promoQueue.grantConsumeMessages(promoTask.taskRole);
    assets.grantReadWrite(promoTask.taskRole);
    promoTask.addToTaskRolePolicy(new iam.PolicyStatement({ actions: ["ecs:UpdateService"], resources: [promoServiceArn] }));
    const promoWorker = new ecs.FargateService(this, "PromoWorker", {
      cluster,
      serviceName: promoServiceName,
      taskDefinition: promoTask,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [workerSg],
      minHealthyPercent: 0,
      circuitBreaker: { rollback: true },
    });
    const promoScaling = new appscaling.ScalableTarget(this, "PromoScaling", {
      serviceNamespace: appscaling.ServiceNamespace.ECS,
      scalableDimension: "ecs:service:DesiredCount",
      resourceId: `service/${cluster.clusterName}/${promoWorker.serviceName}`,
      minCapacity: 0,
      maxCapacity: 1,
    });
    const promoWake = new appscaling.StepScalingAction(this, "PromoWake", {
      scalingTarget: promoScaling,
      adjustmentType: appscaling.AdjustmentType.EXACT_CAPACITY,
    });
    promoWake.addAdjustment({ lowerBound: 0, adjustment: 1 });
    new cloudwatch.Alarm(this, "PromoBacklog", {
      metric: promoQueue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(1), statistic: "Maximum" }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "NORIVA 홍보 영상 대기열에 작업이 남아 있어 영상 작업기를 켜요",
    }).addAlarmAction(new cwActions.ApplicationScalingAction(promoWake));

    // 매주 월요일 오전 9시(서울)에 소재 발굴(시장 리포트)을 대기열에 넣어요.
    // 꺼져 있던 작업 서버는 위 경보가 3분 안에 켜고, 작업 서버가 jobs 행을 만들어 실행해요.
    // 단, 대표가 '소재 발굴' 화면에서 자동 실행을 켰을 때만 조사해요 (기본 꺼짐, studio_settings.scout_auto).
    new scheduler.Schedule(this, "WeeklyScout", {
      description: "NORIVA 주간 시장 리포트와 소재 후보",
      schedule: scheduler.ScheduleExpression.cron({ minute: "0", hour: "9", weekDay: "MON", timeZone: TimeZone.ASIA_SEOUL }),
      target: new schedulerTargets.SqsSendMessage(queue, {
        input: scheduler.ScheduleTargetInput.fromObject({ kind: "scout", trigger: "weekly" }),
        retryAttempts: 2,
      }),
    });

    /* ─── CloudFront ─── */
    // www.도메인으로 들어오면 도메인으로 보내요. 로그인 쿠키와 돌아오는 주소가 한 곳이어야 해서요.
    const wwwRedirect = domain
      ? new cloudfront.Function(this, "WwwRedirect", {
          runtime: cloudfront.FunctionRuntime.JS_2_0,
          code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var host = event.request.headers.host && event.request.headers.host.value;
  if (host === "www.${domain}") {
    var qs = Object.keys(event.request.querystring).length ? "?" + Object.keys(event.request.querystring).map(function (k) { var v = event.request.querystring[k]; return encodeURIComponent(k) + (v.value ? "=" + encodeURIComponent(v.value) : ""); }).join("&") : "";
    return { statusCode: 301, statusDescription: "Moved Permanently", headers: { location: { value: "https://${domain}" + event.request.uri + qs } } };
  }
  return event.request;
}`),
        })
      : undefined;
    // 웹 서버로 가는 길. 도메인이 있으면 HTTPS(양자내성 정책)로, 없으면 예전처럼 HTTP로 가요.
    const webOrigin = () =>
      originHost
        ? new origins.HttpOrigin(originHost, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
            originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
            customHeaders: { "x-noriva-origin": originVerify },
          })
        : new origins.LoadBalancerV2Origin(alb, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            customHeaders: { "x-noriva-origin": originVerify },
          });
    const cdn = new cloudfront.Distribution(this, "Cdn", {
      comment: `NORIVA ${props.stage}`,
      ...(domain && props.certificate ? { domainNames: [domain, `www.${domain}`], certificate: props.certificate } : {}),
      defaultBehavior: {
        ...(wwwRedirect ? { functionAssociations: [{ function: wwwRedirect, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }] } : {}),
        origin: webOrigin(),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
      },
      additionalBehaviors: {
        "/_next/static/*": {
          origin: webOrigin(),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        },
        "/media/*": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(assets),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        },
      },
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // 한국, 일본, 미국, 유럽 포함
    });
    for (const c of originReady) cdn.node.addDependency(c);

    const appUrl = domain ? `https://${domain}` : `https://${cdn.distributionDomainName}`;
    // 소셜 로그인이 돌아올 주소의 기준 (docs/login-setup.md)
    webContainer.addEnvironment("APP_URL", appUrl);

    if (domain && zone) {
      const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(cdn));
      for (const name of [domain, `www.${domain}`]) {
        const id = name === domain ? "Apex" : "Www";
        new route53.ARecord(this, `${id}A`, { zone, recordName: name, target });
        new route53.AaaaRecord(this, `${id}Aaaa`, { zone, recordName: name, target });
      }
    }

    /* ─── 장애 알림 (docs/monitoring.md) ─── */
    const alerts = new sns.Topic(this, "Alerts", { displayName: `NORIVA ${props.stage} 알림` });
    if (props.alertEmail) alerts.addSubscription(new subs.EmailSubscription(props.alertEmail));
    const notify = new cwActions.SnsAction(alerts);
    const alarm = (id: string, a: cloudwatch.AlarmProps) => {
      const x = new cloudwatch.Alarm(this, id, { treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING, ...a });
      x.addAlarmAction(notify);
      x.addOkAction(notify);
    };
    // 웹이 응답하지 않아요 (건강한 서버가 0대)
    alarm("WebDown", {
      metric: webTarget.metrics.healthyHostCount({ period: Duration.minutes(1), statistic: "Minimum" }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
      alarmDescription: "독자 웹이 3분 동안 응답하지 않아요. ECS 웹 서비스 상태와 로그를 확인해 주세요.",
    });
    // 서버 오류(500번대)가 많아요
    alarm("Web5xx", {
      metric: webTarget.metrics.httpCodeTarget(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, { period: Duration.minutes(5), statistic: "Sum" }),
      threshold: 20,
      evaluationPeriods: 1,
      alarmDescription: "5분 동안 서버 오류가 20번 넘게 났어요. 웹 로그를 확인해 주세요.",
    });
    // 결제·로그인 같은 중요한 곳에서 오류 로그가 남았어요
    const appErrors = new logs.MetricFilter(this, "AppErrors", {
      logGroup: webLogs,
      metricNamespace: "NORIVA",
      metricName: `AppErrors-${props.stage}`,
      filterPattern: logs.FilterPattern.anyTerm("crashed", "toss webhook", "toss confirm", "reader login failed", "apple revoke failed", "⨯"),
      metricValue: "1",
    });
    alarm("AppErrorsAlarm", {
      metric: appErrors.metric({ period: Duration.minutes(5), statistic: "Sum" }),
      threshold: 5,
      evaluationPeriods: 1,
      alarmDescription: "5분 동안 결제·로그인 관련 오류 로그가 5번 넘게 남았어요. 웹 로그에서 crashed, toss를 찾아 주세요.",
    });
    // DB 저장 공간이 2GB 아래로
    alarm("DbStorageLow", {
      metric: db.metricFreeStorageSpace({ period: Duration.minutes(15) }),
      threshold: 2 * 1024 ** 3,
      comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 1,
      alarmDescription: "DB 남은 저장 공간이 2GB 아래예요. 저장 공간을 늘려 주세요.",
    });
    alarm("DbCpuHigh", {
      metric: db.metricCPUUtilization({ period: Duration.minutes(5) }),
      threshold: 85,
      evaluationPeriods: 3,
      alarmDescription: "DB CPU가 15분 넘게 85%를 넘어요. 느린 화면이 있는지 확인해 주세요.",
    });
    // 제작 작업이 세 번 실패해서 실패함(DLQ)에 들어갔어요
    alarm("JobsFailed", {
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: "Maximum" }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      alarmDescription: "제작 작업이 세 번 실패해서 멈췄어요. 스튜디오 작업 큐를 확인해 주세요.",
    });
    new CfnOutput(this, "AlertsTopic", { value: alerts.topicArn });

    new CfnOutput(this, "Url", { value: appUrl });
    new CfnOutput(this, "CloudFrontUrl", { value: `https://${cdn.distributionDomainName}` });
    new CfnOutput(this, "AppSecretName", { value: appSecret.secretName });
    new CfnOutput(this, "QueueUrl", { value: queue.queueUrl });
    new CfnOutput(this, "AssetsBucket", { value: assets.bucketName });
    new CfnOutput(this, "ClusterName", { value: cluster.clusterName });
    new CfnOutput(this, "WebServiceName", { value: web.serviceName });
  }
}

// CloudFront가 원본에 연결할 때 쓰는 AWS 관리형 IP 목록만 ALB에 들어오게 해요.
// 계정 없이 synth만 할 때(로컬 확인)는 조회할 수 없어서 임시로 모두 허용하고, 헤더 검사가 막아요.
function cloudFrontPeer(stack: Stack): ec2.IPeer {
  if (Token.isUnresolved(stack.account)) return ec2.Peer.anyIpv4();
  const pl = ec2.PrefixList.fromLookup(stack, "CloudFrontOriginFacing", {
    prefixListName: "com.amazonaws.global.cloudfront.origin-facing",
  });
  return ec2.Peer.prefixList(pl.prefixListId);
}
