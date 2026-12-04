import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { rewrite } from "./rewrite.mjs";

/**
 * SES가 support@ 메일을 받아 S3에 넣은 뒤 이 함수를 불러요. 그 메일을 FORWARD_TO(대표 메일)로 넘겨요.
 * 스팸·바이러스 판정이 FAIL인 메일은 넘기지 않아요 (S3에는 남아 있어요).
 */
const s3 = new S3Client({});
const ses = new SESv2Client({});

export async function handler(event) {
  const { BUCKET, PREFIX = "", FORWARD_TO, FORWARD_FROM } = process.env;
  for (const rec of event.Records ?? []) {
    const { mail, receipt } = rec.ses;
    if (receipt.spamVerdict?.status === "FAIL" || receipt.virusVerdict?.status === "FAIL") {
      console.log(JSON.stringify({ skip: "spam_or_virus", id: mail.messageId }));
      continue;
    }
    const obj = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `${PREFIX}${mail.messageId}` }));
    const raw = Buffer.from(await obj.Body.transformToByteArray()).toString("latin1");
    const out = rewrite(raw, { forwardFrom: FORWARD_FROM });
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: FORWARD_FROM,
        Destination: { ToAddresses: FORWARD_TO.split(",").map((x) => x.trim()).filter(Boolean) },
        Content: { Raw: { Data: Buffer.from(out, "latin1") } },
      }),
    );
    console.log(JSON.stringify({ forwarded: mail.messageId }));
  }
}
