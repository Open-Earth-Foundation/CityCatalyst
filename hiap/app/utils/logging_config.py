import logging
import os


def _keep_access_log(record: logging.LogRecord) -> bool:
    """Skip only Uvicorn's INFO access record for a successful GET /."""
    match record.args:
        case (_, "GET", "/", _, 200):
            return record.levelno != logging.INFO
    return True


def setup_logger() -> None:
    """Configure application logging and filter successful health checks."""
    logging.getLogger("uvicorn.access").addFilter(_keep_access_log)
    env_level = os.getenv("LOG_LEVEL", "INFO").upper().strip()
    level = getattr(logging, env_level, logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(filename)s:%(lineno)d - %(levelname)s - %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        force=True,
    )
