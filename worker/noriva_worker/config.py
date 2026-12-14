import os
from dataclasses import dataclass

from .dburl import database_url


@dataclass(frozen=True)
class Config:
    database_url: str
    sqs_queue_url: str
    aws_region: str
    model: str
    effort: str
    max_attempts: int
    poll_seconds: float
    image_model: str
    image_price: float
    art_candidates: int
    art_pass_score: int
    art_max_panels: int
    art_parallel: int
    idle_minutes: float
    ecs_cluster: str
    ecs_service: str
    art_test_panels: int = 5
    art_plan_model: str = ""
    art_check_model: str = ""
    cover_model: str = ""
    # 이 작업기가 맡을 작업 종류 (쉼표로). 비우면 전부. 영상 작업기는 promo_shots,promo_render만 맡아요
    only_types: tuple[str, ...] = ()
    skip_types: tuple[str, ...] = ()
    promo_budget: float = 8.0
    promo_parallel: int = 3

    @staticmethod
    def from_env() -> "Config":
        return Config(
            database_url=database_url(),
            sqs_queue_url=os.environ.get("SQS_QUEUE_URL", ""),
            aws_region=os.environ.get("AWS_REGION", "ap-northeast-2"),
            model=os.environ.get("NORIVA_TEXT_MODEL", "claude-opus-5-5"),
            effort=os.environ.get("NORIVA_TEXT_EFFORT", "high"),
            max_attempts=int(os.environ.get("NORIVA_MAX_ATTEMPTS", "3")),
            poll_seconds=float(os.environ.get("NORIVA_POLL_SECONDS", "3")),
            # 그림 모델: 인물 시트를 참조로 줄 수 있는 모델이어야 해요 (fal의 "<모델>/edit" 경로)
            image_model=os.environ.get("NORIVA_IMAGE_MODEL", "fal-ai/nano-banana-pro"),
            image_price=float(os.environ.get("NORIVA_IMAGE_PRICE", "0.15")),
            # 표지만 따로 그리는 모델. 비우면 위 image_model로 그려요. 새 모델이 안 되면 image_model로 돌아가요.
            cover_model=os.environ.get("NORIVA_COVER_MODEL", "google/nano-banana-3"),
            art_candidates=int(os.environ.get("NORIVA_ART_CANDIDATES", "2")),
            art_pass_score=int(os.environ.get("NORIVA_ART_PASS_SCORE", "80")),
            art_max_panels=int(os.environ.get("NORIVA_ART_MAX_PANELS", "80")),
            art_parallel=int(os.environ.get("NORIVA_ART_PARALLEL", "4")),
            art_test_panels=int(os.environ.get("NORIVA_ART_TEST_PANELS", "5")),
            # 작화의 컷 목록·검사만 다른 글 모델로 시험할 때 (예: claude-fable-5-2). 비우면 기본 모델
            art_plan_model=os.environ.get("NORIVA_ART_PLAN_MODEL", ""),
            art_check_model=os.environ.get("NORIVA_ART_CHECK_MODEL", ""),
            # AWS: 할 일이 없는 상태가 이만큼 이어지면 작업 서버를 0대로 줄이고 끝나요 (0이면 끄지 않음)
            idle_minutes=float(os.environ.get("WORKER_IDLE_MINUTES", "0")),
            ecs_cluster=os.environ.get("ECS_CLUSTER", ""),
            ecs_service=os.environ.get("ECS_SERVICE", ""),
            only_types=_types("WORKER_JOB_TYPES"),
            skip_types=_types("WORKER_SKIP_JOB_TYPES"),
            # 작품 하나의 홍보 영상에 쓸 수 있는 돈 (달러)
            promo_budget=float(os.environ.get("NORIVA_PROMO_BUDGET_USD", "8")),
            promo_parallel=int(os.environ.get("NORIVA_PROMO_PARALLEL", "3")),
        )


def _types(name: str) -> tuple[str, ...]:
    return tuple(t.strip() for t in os.environ.get(name, "").split(",") if t.strip())
