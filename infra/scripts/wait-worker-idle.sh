#!/usr/bin/env bash
# 배포 전 확인 (CLAUDE.md 1-6): 제작 서버가 작업 중이면 배포하지 않고 끝날 때까지 기다려요.
# 제작 서버는 할 일이 없으면 15분 뒤 스스로 0대로 꺼져요. 꺼진(0대) 상태가 확인되면 배포해요.
# 쓰는 법: wait-worker-idle.sh <스택 이름> <스테이지> <최대 대기 분>
set -euo pipefail
stack="$1"
stage="$2"
max_minutes="${3:-120}"
region="${AWS_REGION:-ap-northeast-2}"

out() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

if ! aws cloudformation describe-stacks --region "$region" --stack-name "$stack" >/dev/null 2>&1; then
  echo "스택 $stack 이 아직 없어요. 처음 배포라 기다릴 작업이 없어요."
  exit 0
fi
cluster="$(out ClusterName)"
queue="$(out QueueUrl)"
service="noriva-${stage}-worker"
# 홍보 영상 전용 작업기 (없으면 0으로 봐요: 처음 배포 전)
promo="noriva-${stage}-promo"
deadline=$(( $(date +%s) + max_minutes * 60 ))

while :; do
  read -r d1 r1 p1 < <(aws ecs describe-services --region "$region" --cluster "$cluster" --services "$service" \
    --query "services[0].[desiredCount,runningCount,pendingCount]" --output text)
  read -r d2 r2 p2 < <(aws ecs describe-services --region "$region" --cluster "$cluster" --services "$promo" \
    --query "services[?status=='ACTIVE'] | [0].[desiredCount,runningCount,pendingCount]" --output text)
  [[ "$d2" == "None" || -z "$d2" ]] && d2=0 r2=0 p2=0
  desired=$(( d1 + d2 )) running=$(( r1 + r2 )) pending=$(( p1 + p2 ))
  read -r waiting working < <(aws sqs get-queue-attributes --region "$region" --queue-url "$queue" \
    --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
    --query "Attributes.[ApproximateNumberOfMessages,ApproximateNumberOfMessagesNotVisible]" --output text)
  echo "$(date -u +%H:%M:%S) 제작 서버 desired=$desired running=$running pending=$pending, 대기열 대기=$waiting 처리중=$working"
  if [[ "$desired" == "0" && "$running" == "0" && "$pending" == "0" ]]; then
    echo "제작 서버가 꺼져 있어요. 실행 중인 작업이 없으니 배포해요."
    exit 0
  fi
  if (( $(date +%s) >= deadline )); then
    echo "::error::제작 서버가 ${max_minutes}분 넘게 켜져 있어 배포하지 않았어요. 작업이 끝난 뒤 다시 배포해 주세요."
    exit 1
  fi
  sleep 60
done
