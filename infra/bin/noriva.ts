import { App } from "aws-cdk-lib";
import { NorivaStack } from "../lib/noriva-stack";
import { NorivaCertStack } from "../lib/cert-stack";
import { NorivaGithubDeployStack } from "../lib/github-deploy-stack";
import { NorivaMailStack } from "../lib/mail-stack";

const app = new App();
// 스테이지: staging(출시 전 시험, 스토어 심사용) / prod(운영). 기본은 staging.
const stage = (app.node.tryGetContext("stage") as string) ?? "staging";
// 서비스 도메인: npx cdk deploy --all -c domain=k-noriva.com (Route 53에 호스팅 영역이 있어야 해요)
const domain = (app.node.tryGetContext("domain") as string | undefined)?.trim() || undefined;
const account = process.env.CDK_DEFAULT_ACCOUNT;

const cert = domain
  ? new NorivaCertStack(app, `Noriva-${stage}-Cert`, {
      domain,
      env: { account, region: "us-east-1" },
      crossRegionReferences: true,
    })
  : undefined;

// 장애 알림 이메일: -c alertEmail=... 또는 GitHub 변수 ALERT_EMAIL (docs/monitoring.md)
const alertEmail = (app.node.tryGetContext("alertEmail") as string | undefined)?.trim() || process.env.ALERT_EMAIL?.trim() || undefined;

new NorivaStack(app, `Noriva-${stage}`, {
  stage,
  domain,
  alertEmail,
  certificate: cert?.certificate,
  crossRegionReferences: Boolean(cert),
  env: {
    account,
    region: "ap-northeast-2", // 서울
  },
});

// 고객센터 메일 support@도메인 → 대표 메일로 넘기기 (docs/support-mail.md). 넘겨 줄 주소가 있을 때만 만들어요.
//   GitHub 변수 SUPPORT_FORWARD_TO (또는 -c mailForwardTo=...)
//   SES에 도메인 인증이 이미 있으면 SUPPORT_MAIL_IDENTITY=existing, 이미 켜진 받기 규칙 묶음이 있으면 SUPPORT_MAIL_RULESET=<이름>
const ctx = (k: string, env: string) => (app.node.tryGetContext(k) as string | undefined)?.trim() || process.env[env]?.trim() || undefined;
const mailForwardTo = ctx("mailForwardTo", "SUPPORT_FORWARD_TO");
if (domain && mailForwardTo) {
  new NorivaMailStack(app, "Noriva-Mail", {
    domain,
    forwardTo: mailForwardTo,
    identityExists: ctx("mailIdentity", "SUPPORT_MAIL_IDENTITY") === "existing",
    activeRuleSet: ctx("mailRuleSet", "SUPPORT_MAIL_RULESET"),
    env: { account, region: "ap-northeast-2" },
  });
}

// GitHub Actions 배포 권한: 처음 한 번만 PC에서 만들어요 (docs/aws-deploy.md 7절).
//   npx cdk deploy Noriva-GithubDeploy -c githubDeploy=1 [-c githubOidc=existing]
// 평소 배포(--all)에는 들어가지 않아요.
if (app.node.tryGetContext("githubDeploy")) {
  new NorivaGithubDeployStack(app, "Noriva-GithubDeploy", {
    repoSubjects: ["repo:jmbcorp-01@146903547/NORIVA@1461593529", "repo:jmbcorp-01/NORIVA"],
    existingProvider: app.node.tryGetContext("githubOidc") === "existing",
    env: { account, region: "ap-northeast-2" },
  });
}
