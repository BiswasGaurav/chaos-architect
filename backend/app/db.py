from collections.abc import Iterator
from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine
from app.config import settings


def _normalize_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://"):
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


_db_url = _normalize_database_url(settings.database_url)
_is_sqlite = _db_url.startswith("sqlite")
_connect_args = {"check_same_thread": False, "timeout": 15} if _is_sqlite else {}
engine = create_engine(
    _db_url,
    echo=False,
    connect_args=_connect_args,
    pool_pre_ping=not _is_sqlite,
)

if _is_sqlite:

    @event.listens_for(engine, "connect")
    def _configure_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA busy_timeout=5000")
            cursor.execute("PRAGMA synchronous=NORMAL")
        except Exception:
            pass
        finally:
            cursor.close()


def init_db() -> None:
    """Create database tables if they do not exist."""
    import app.models.db_models  # noqa: F401

    SQLModel.metadata.create_all(engine)


def get_session() -> Iterator[Session]:
    """FastAPI dependency yielding a scoped SQLModel session."""
    with Session(engine) as session:
        yield session
