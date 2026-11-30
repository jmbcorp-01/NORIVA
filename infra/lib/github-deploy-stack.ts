import { CfnOutput, Duration, Stack, type StackProps, aws_iam as iam } from "aws-cdk-lib";
import type { Construct } from "constructs";

type Props = StackProps & {
  /**
   * GitHub이 보내는 저장소 이름표. 저장소가 '바뀌지 않는 ID' 방식(use_immutable_subject)을 쓰면
   * repo:소유자@숫자ID/이름@숫자ID 형식이에요. 두 형식을 모두 넣어 둬요.
   */
  repoSubjects: string[];
  /** 같은 계정에 GitHub 연결(OIDC 제공자)이 이미 있으면 true. 다른 프로젝트가 먼저 만들었을 수 있어요. */
  existingProvider: boolean;
};

/**
 * GitHub Actions 배포용 권한 (처음 한 번만 PC에서 배포해요, docs/aws-deploy.md 7절).
 * 비밀 키를 저장하지 않아요. GitHub이 배포할 때마다 main 브랜치임을 증명하고 1시간짜리 임시 권한을 받아요.
 * 이 역할은 CDK 준비 역할(cdk bootstrap이 만든 것)을 빌려 쓰고, 배포 전 확인용으로 제작 서버 상태만 읽을 수 있어요.
 */
export class NorivaGithubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props);
    const host = "token.actions.githubusercontent.com";
    const provider = props.existingProvider
      ? iam.OidcProviderNative.fromOidcProviderArn(this, "Github", `arn:${this.partition}:iam::${this.account}:oidc-provider/${host}`)
      : new iam.OidcProviderNative(this, "Github", { url: `https://${host}`, clientIds: ["sts.amazonaws.com"] });

    const role = new iam.Role(this, "DeployRole", {
      roleName: "noriva-github-deploy",
      description: "NORIVA GitHub Actions deploy (main branch only)",
      maxSessionDuration: Duration.hours(4),
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${host}:aud`]: "sts.amazonaws.com",
          [`${host}:sub`]: props.repoSubjects.map((r) => `${r}:ref:refs/heads/main`),
        },
      }),
    });
    // cdk deploy: 준비 역할(배포, 파일·이미지 올리기, 조회)을 빌려 써요. 실제 자원 변경은 준비 역할이 해요.
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sts:AssumeRole", "sts:TagSession"],
        resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-*`],
      }),
    );
    // 배포 전 확인: 제작 서버가 켜져 있는지, 대기열에 처리 중인 작업이 있는지 읽기만 해요
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["cloudformation:DescribeStacks", "ecs:DescribeServices", "sqs:GetQueueAttributes"],
        resources: ["*"],
      }),
    );
    new CfnOutput(this, "RoleArn", { value: role.roleArn, description: "GitHub 저장소 변수 AWS_DEPLOY_ROLE_ARN에 넣어요" });
  }
}
