"""
Climate Advisor Configuration Module

This module is responsible for loading and orchestrating all configuration for the Climate Advisor service.
It serves as the integration layer between multiple configuration sources:

1. LLM Configuration (llm_config.yaml): Models, prompts, and API settings
2. Environment Variables (.env): Sensitive data, deployment-specific overrides
3. Application Defaults: Fallback values for optional settings

The module provides a unified Settings object that combines all configuration sources
with proper validation, type safety, and environment-specific overrides.

Key Components:
- LLMConfig: Pydantic models for YAML-based LLM configuration
- Settings: Main configuration class combining all sources
- get_settings(): Singleton factory for application-wide config access

Usage:
    from app.config import get_settings
    settings = get_settings()
    # Access LLM config: settings.llm.models.orchestrator.name
    # Access app config: settings.port, settings.database_url
"""

import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import yaml
from dotenv import dotenv_values, find_dotenv, load_dotenv
from pydantic import BaseModel, Field

_ENV_LOADED = False


def _load_environment() -> None:
    """Load environment variables from .env files within the service.

    We prioritise .env files located inside the climate-advisor service folder,
    preferring the current working directory and falling back to the service
    root. Files outside the service are ignored to avoid leaking config between
    microservices.
    """
    global _ENV_LOADED
    if _ENV_LOADED:
        return

    service_root = Path(__file__).resolve().parents[3]  # climate-advisor/

    def _within_service(path: Path) -> bool:
        try:
            path.relative_to(service_root)
        except ValueError:
            return False
        return True

    candidate_paths: list[Path] = []

    dotenv_path = find_dotenv(usecwd=True)
    if dotenv_path:
        resolved_dotenv = Path(dotenv_path).resolve()
        if _within_service(resolved_dotenv):
            candidate_paths.append(resolved_dotenv)

    candidate_paths.append(service_root / ".env")

    loaded_paths: set[Path] = set()
    for candidate in candidate_paths:
        try:
            resolved = candidate.resolve()
        except FileNotFoundError:
            # Path.resolve(strict=False) (default) should not raise, but guard just in case.
            resolved = candidate

        if resolved in loaded_paths or not resolved.exists():
            continue

        loaded = load_dotenv(resolved, override=False)
        if loaded:
            # Backfill missing (or empty) values explicitly to handle environments
            # that scrub secrets by setting them to empty strings.
            for key, value in dotenv_values(resolved).items():
                if value is None:
                    continue
                current = os.getenv(key)
                if current is None:
                    os.environ[key] = value
        loaded_paths.add(resolved)

    _ENV_LOADED = True


# Load environment variables at import time so that downstream modules/tests
# see expected values even before get_settings() is invoked.
_load_environment()


def _parse_bool(value: Optional[str], default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_int(value: Optional[str], default: Optional[int]) -> Optional[int]:
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        return default


class RoleModelConfig(BaseModel):
    name: str
    description: Optional[str] = None
    supports_streaming: Optional[bool] = None
    temperature: float | None = None
    reasoning_effort: (
        Literal["none", "low", "medium", "high", "xhigh", "max"] | None
    ) = None


class ResearchModelConfig(BaseModel):
    """OpenRouter model settings for bounded CNB workflows."""

    name: str
    reasoning_effort: Literal["low", "medium", "high"] = "medium"


class ModelsConfig(BaseModel):
    cnb_chat_suggestions: ResearchModelConfig | None = None
    orchestrator: RoleModelConfig
    agentic_flow: Optional[RoleModelConfig] = None
    cnb_chat: Optional[RoleModelConfig] = None
    funding_research: ResearchModelConfig
    funder_identity: ResearchModelConfig
    cnb_source_reader: ResearchModelConfig
    cnb_point_reader: ResearchModelConfig | None = None
    cnb_narrative_synthesizer: ResearchModelConfig | None = None
    cnb_point_embedding_model: str | None = None
    cnb_source_synthesizer: ResearchModelConfig
    cnb_golden_set_judge: ResearchModelConfig | None = None
    cnb_chapter_drafter: ResearchModelConfig | None = None
    cnb_chapter_support_checker: ResearchModelConfig | None = None
    cnb_source_impact_reviewer: ResearchModelConfig | None = None
    cnb_chat_edit_planner: ResearchModelConfig | None = None
    cnb_chapter_validator: ResearchModelConfig
    cnb_funder_extractor: ResearchModelConfig


class StationaryEnergyPromptBudgetFlowConfig(BaseModel):
    max_prompt_tokens: Optional[int] = 150000
    max_normalized_rows_per_candidate: Optional[int] = 5
    include_source_data: Optional[bool] = False


class StationaryEnergyPromptBudgetConfig(BaseModel):
    chat_context: StationaryEnergyPromptBudgetFlowConfig = Field(
        default_factory=StationaryEnergyPromptBudgetFlowConfig,
    )


class CnbSourcePromptBudgetConfig(BaseModel):
    """Limits for source-preserving Concept Note analysis."""

    independent_field_search_enabled: bool = False

    max_partition_tokens: int = Field(default=50000, ge=1000)
    max_concurrency: int = Field(default=3, ge=1, le=3)
    max_key_excerpts: int = Field(default=8, ge=1, le=20)
    max_chapter_excerpts: int = Field(default=8, ge=1, le=20)
    max_chapter_excerpt_tokens: int = Field(default=24000, ge=0)
    max_topics: int = Field(default=12, ge=1, le=30)
    max_question_chars: int = Field(default=2000, ge=1, le=10000)
    # Above this whole-request size, agents fall back to summaries and quotations.
    context_window_tokens: int = Field(default=350000, ge=0)


class CnbSourceImpactPromptBudgetConfig(BaseModel):
    """Limits for choosing and grounding chapters affected by a new source."""

    max_prompt_tokens: int = Field(default=50000, ge=2000)
    max_chapter_slice_tokens: int = Field(default=12000, ge=500)
    max_gap_queries: int = Field(default=40, ge=0, le=200)


class CnbEditPromptBudgetConfig(BaseModel):
    """Limits for the edit tool loop and concurrent chapter semantic reviews."""

    max_prompt_tokens: int = Field(default=50000, ge=2000)
    max_concurrency: int = Field(default=5, ge=1, le=5)
    max_agent_turns: int = Field(default=12, ge=3, le=30)
    max_review_repairs: int = Field(default=2, ge=0, le=3)
    max_searches: int = Field(default=100, ge=1, le=1000)
    timeout_seconds: int = Field(default=300, ge=30, le=600)


class CnbValidationPromptBudgetConfig(BaseModel):
    """Full-prompt limit for non-truncating chapter validation batches."""

    max_prompt_tokens: int = Field(default=50000, ge=1000)


class CnbFunderImportPromptBudgetConfig(BaseModel):
    """Limit for reading one uploaded funder document in a single model call."""

    max_document_tokens: int = Field(default=120000, ge=1000)


class PromptBudgetConfig(BaseModel):
    tokenizer_encoding: str = "o200k_base"
    stationary_energy: StationaryEnergyPromptBudgetConfig = Field(
        default_factory=StationaryEnergyPromptBudgetConfig,
    )
    cnb_sources: CnbSourcePromptBudgetConfig = Field(
        default_factory=CnbSourcePromptBudgetConfig,
    )
    cnb_source_impact: CnbSourceImpactPromptBudgetConfig = Field(
        default_factory=CnbSourceImpactPromptBudgetConfig,
    )
    cnb_edits: CnbEditPromptBudgetConfig = Field(
        default_factory=CnbEditPromptBudgetConfig
    )
    cnb_validation: CnbValidationPromptBudgetConfig = Field(
        default_factory=CnbValidationPromptBudgetConfig,
    )
    cnb_funder_import: CnbFunderImportPromptBudgetConfig = Field(
        default_factory=CnbFunderImportPromptBudgetConfig,
    )


class GenerationConfig(BaseModel):
    prompt_budget: PromptBudgetConfig = Field(
        default_factory=PromptBudgetConfig,
    )


class PromptsConfig(BaseModel):
    """Configured prompt entry points and include-aware prompt loading."""

    cnb_chat_suggestions: str = "prompts/cnb/chat_suggestions.md"
    cnb_gap_question: str = "prompts/cnb/gap_question.md"
    document_point_extraction: str = "prompts/cnb/document_point_extraction.md"
    document_setup_reading: str = "prompts/cnb/document_setup_reading.md"
    document_setup_whole_reading: str = "prompts/cnb/document_setup_whole_reading.md"
    document_setup_search: str = "prompts/cnb/document_setup_search.md"
    document_field_search: str = "prompts/cnb/document_field_search.md"
    document_narrative_synthesis: str = "prompts/cnb/document_narrative_synthesis.md"
    document_point_question: str = "prompts/cnb/document_point_question.md"

    core: str
    chat: str
    stationary_energy_review: Optional[str] = None
    cnb_chat: str = "prompts/cnb/chat.md"
    cnb_funding_opportunity_research: str
    cnb_funder_identity_matching: str
    cnb_similar_project_matching: str
    cnb_source_document_mapping: str = "prompts/cnb/source_document_mapping.md"
    cnb_source_summary_synthesis: str = "prompts/cnb/source_summary_synthesis.md"
    cnb_source_question_reading: str = "prompts/cnb/source_question_reading.md"
    cnb_source_chapter_evidence: str = "prompts/cnb/source_chapter_evidence.md"
    cnb_source_chapter_evidence_selection: str = (
        "prompts/cnb/source_chapter_evidence_selection.md"
    )
    cnb_golden_set_extraction_judge: str = "benchmark/cnb/prompts/extraction.md"
    cnb_golden_set_chapter_writing_judge: str = "benchmark/cnb/prompts/chapter_writing.md"
    cnb_golden_set_verification_judge: str = "benchmark/cnb/prompts/verification.md"
    cnb_golden_set_editing_judge: str = "benchmark/cnb/prompts/editing.md"
    cnb_chapter_drafting: str = "prompts/cnb/chapter_drafting.md"
    cnb_chapter_support_check: str = "prompts/cnb/chapter_support_check.md"
    cnb_source_impact_review: str = "prompts/cnb/source_impact_review.md"
    cnb_chat_edit_planner: str = "prompts/cnb/chat_edit_planner.md"
    cnb_chat_edit_review: str = "prompts/cnb/chat_edit_review.md"
    cnb_draft_overview: str = "prompts/cnb/draft_overview.md"
    cnb_chapter_validation_completeness: str = (
        "prompts/cnb/chapter_validation_completeness.md"
    )
    cnb_chapter_validation_consistency: str = (
        "prompts/cnb/chapter_validation_consistency.md"
    )
    cnb_chapter_validation_answered_gaps: str = (
        "prompts/cnb/chapter_validation_answered_gaps.md"
    )
    cnb_funder_document_extraction: str = (
        "prompts/cnb/funder_document_extraction.md"
    )
    cnb_template_document_extraction: str = (
        "prompts/cnb/template_document_extraction.md"
    )

    def get_prompt(self, prompt_type: str) -> str:
        """Load prompt content from file."""
        prompt_path = getattr(self, prompt_type)
        if not prompt_path:
            raise ValueError(f"Prompt type '{prompt_type}' not configured")

        search_roots = self._prompt_search_roots()
        full_path = self._find_prompt_path(prompt_path, search_roots)
        return self._read_prompt_file(full_path, search_roots, set()).strip()

    def compose_prompt(self, workflow_prompt_type: str) -> str:
        """Compose the shared core prompt with one workflow-specific prompt."""
        if workflow_prompt_type not in {
            "chat",
            "stationary_energy_review",
            "cnb_chat",
        }:
            raise ValueError(
                "Workflow prompt type must be 'chat', 'stationary_energy_review', "
                "or 'cnb_chat'"
            )

        core_prompt = self.get_prompt("core").strip()
        workflow_prompt = self.get_prompt(workflow_prompt_type).strip()
        return (
            f"{core_prompt}\n\n"
            "<additional_instructions>\n"
            f"{workflow_prompt}\n"
            "</additional_instructions>"
        ).strip()

    @staticmethod
    def _prompt_search_roots() -> list[Path]:
        """Build search roots for development and containerized environments."""
        search_roots = [
            Path.cwd(),  # Container root or current working directory
            Path(__file__).resolve().parents[3],  # climate-advisor/
        ]

        current = Path(__file__).resolve()
        for _ in range(10):
            current = current.parent
            if (current / "llm_config.yaml").exists():
                search_roots.append(current)
                break

        return search_roots

    @staticmethod
    def _find_prompt_path(
        prompt_path: str,
        search_roots: list[Path],
        *,
        relative_to: Optional[Path] = None,
    ) -> Path:
        """Resolve a prompt path from include-relative and configured roots."""
        candidates: list[Path] = []
        path = Path(prompt_path)
        if relative_to is not None:
            candidates.append(relative_to / path)
        candidates.extend(root / path for root in search_roots)

        for candidate in candidates:
            if candidate.exists():
                return candidate

        raise FileNotFoundError(f"Prompt file not found: {Path.cwd() / prompt_path}")

    @classmethod
    def _read_prompt_file(
        cls,
        prompt_path: Path,
        search_roots: list[Path],
        seen: set[Path],
    ) -> str:
        """Read a prompt file and recursively expand include directives."""
        # Guard against include cycles before reading nested prompt files.
        resolved_path = prompt_path.resolve()
        if resolved_path in seen:
            raise ValueError(f"Recursive prompt include detected: {resolved_path}")

        seen.add(resolved_path)
        content = resolved_path.read_text(encoding="utf-8")
        resolved_lines: list[str] = []

        # Expand include directives in-place so configured prompts stay composable.
        for line in content.splitlines():
            include_path = cls._parse_include_directive(line)
            if include_path is None:
                resolved_lines.append(line)
                continue

            included_path = cls._find_prompt_path(
                include_path,
                search_roots,
                relative_to=resolved_path.parent,
            )
            resolved_lines.append(
                cls._read_prompt_file(included_path, search_roots, seen)
            )

        # Remove this file from the recursion stack before returning to callers.
        seen.remove(resolved_path)
        return "\n".join(resolved_lines)

    @staticmethod
    def _parse_include_directive(line: str) -> Optional[str]:
        """Extract the path from a prompt include directive line."""
        stripped = line.strip()
        if not (stripped.startswith("{{ include:") and stripped.endswith("}}")):
            return None

        include_path = stripped[len("{{ include:") : -2].strip()
        return include_path.strip("\"'")


class OpenRouterConfig(BaseModel):
    base_url: str
    timeout_ms: Optional[int] = None
    retry_attempts: Optional[int] = None
    retry_delay_ms: Optional[int] = None


class OpenAIConfig(BaseModel):
    base_url: str
    timeout_ms: Optional[int] = None
    embedding_model: str


class APIConfig(BaseModel):
    openrouter: OpenRouterConfig
    openai: OpenAIConfig
    requests: Optional[Dict[str, Any]] = None


class FirecrawlToolConfig(BaseModel):
    """Connection settings for the offline Firecrawl research tool."""

    base_url: str = "https://api.firecrawl.dev/v2"
    timeout_seconds: int = 120


class ToolConfig(BaseModel):
    climate_vector_search: Dict[str, Any] = Field(
        default={"top_k": 3, "min_score": 0.6},
        description="Climate vector search tool configuration (loaded from llm_config.yaml if present, otherwise uses this fallback default)",
    )
    firecrawl: FirecrawlToolConfig = Field(default_factory=FirecrawlToolConfig)
    # Numbers here are just a fallback if the llm_config.yaml is not present


class RetentionConfig(BaseModel):
    """Configuration for conversation history pruning and retention.

    Note: Full tool metadata is ALWAYS persisted to the database.
    Pruning only affects what is sent to the LLM context.
    """

    # Number of most recent turns to preserve in LLM context.
    # Tool metadata is never sent as extra keys on input items; instead, recent tool outputs
    # are injected as additional SYSTEM messages (role/content only) for preserved turns.
    preserve_turns: Optional[int] = 10

    # Maximum number of messages to load from database per request
    max_loaded_messages: Optional[int] = 20

    # Whether to apply the pruning window for tool-output SYSTEM message injection.
    # Full metadata is always saved to DB regardless of this setting.
    prune_tools_for_llm: Optional[bool] = True


class ConversationConfig(BaseModel):
    history_limit: Optional[int] = 5
    include_history: Optional[bool] = True
    retention: Optional[RetentionConfig] = RetentionConfig()


class FeaturesConfig(BaseModel):
    streaming_enabled: Optional[bool] = None
    dynamic_model_selection: Optional[bool] = None
    dynamic_parameters: Optional[bool] = None


class LoggingConfig(BaseModel):
    log_requests: Optional[bool] = None
    log_responses: Optional[bool] = None
    log_performance: Optional[bool] = None
    log_usage_stats: Optional[bool] = None


class LangSmithConfig(BaseModel):
    project: Optional[str] = None
    endpoint: Optional[str] = None
    tracing_enabled: Optional[bool] = None


class ObservabilityConfig(BaseModel):
    langsmith: Optional[LangSmithConfig] = None


class CacheConfig(BaseModel):
    enabled: Optional[bool] = None
    ttl_seconds: Optional[int] = None
    max_size_mb: Optional[int] = None


class StreamingConfig(BaseModel):
    """Bound recovery for transport failures after a model opens its stream."""

    retry_attempts: int = Field(default=2, ge=0, le=3)
    retry_delay_ms: int = Field(default=500, ge=0, le=5000)


class ChatConfig(BaseModel):
    """Execution bounds for streamed chat runs."""

    # Maximum model turns per streamed run. N_MAX = 4 cities cost up to
    # 1 + 2 * 4 + 1 = 10 sequential turns, so the SDK default of 10 has no slack.
    max_agent_turns: int = Field(default=16, ge=1, le=64)


class LLMConfig(BaseModel):
    models: ModelsConfig
    generation: GenerationConfig = Field(default_factory=GenerationConfig)
    prompts: PromptsConfig
    api: APIConfig
    streaming: StreamingConfig = Field(default_factory=StreamingConfig)
    chat: ChatConfig = Field(default_factory=ChatConfig)
    conversation: Optional[ConversationConfig] = ConversationConfig()
    features: FeaturesConfig
    logging: LoggingConfig
    cache: Optional[CacheConfig] = None
    tools: ToolConfig = ToolConfig()
    observability: Optional[ObservabilityConfig] = None


def _load_llm_config() -> LLMConfig:
    """Load LLM configuration from YAML file."""
    # Look for the config file in the current working directory (container root)
    config_path = Path.cwd() / "llm_config.yaml"

    # Also try the parent directory for local development
    if not config_path.exists():
        config_path = Path(__file__).parent.parent.parent.parent / "llm_config.yaml"

    if not config_path.exists():
        raise FileNotFoundError(f"LLM config file not found at {config_path}")

    with open(config_path, "r", encoding="utf-8") as f:
        config_data = yaml.safe_load(f)

    config = LLMConfig(**config_data)

    # CHAT_MAX_AGENT_TURNS overrides the YAML value, for example to force the turn limit locally.
    override = os.getenv("CHAT_MAX_AGENT_TURNS")
    if override:
        config.chat = ChatConfig(max_agent_turns=int(override))
    return config


class Settings(BaseModel):
    app_name: str = "Climate Advisor Service"
    port: int = int(os.getenv("CA_PORT", "8080"))
    log_level: str = os.getenv("CA_LOG_LEVEL", "info")
    cors_origins: List[str] = []
    ca_feature_flags: str = os.getenv("CA_FEATURE_FLAGS", "")

    # LLM Configuration (loaded from YAML)
    llm: LLMConfig

    # OpenRouter credentials come from env; non-secret routing/model config lives in llm_config.yaml.
    openrouter_api_key: str | None = os.getenv("OPENROUTER_API_KEY")
    openrouter_base_url: str | None = None
    openrouter_model: str | None = None

    # OpenAI configuration for embeddings
    openai_api_key: str | None = os.getenv("OPENAI_API_KEY")

    # Firecrawl is used only by the offline CNB research CLI.
    firecrawl_api_key: str | None = os.getenv("FIRECRAWL_API_KEY")

    # LangSmith tracing configuration
    # Only API key comes from .env for security
    # All other settings (endpoint, project, tracing_enabled) must be in llm_config.yaml
    langsmith_api_key: str | None = os.getenv("LANGSMITH_API_KEY")
    langsmith_endpoint: str | None = None
    langsmith_project: str | None = None
    langsmith_tracing_enabled: bool = False

    # Database configuration
    database_url: str | None = os.getenv("CA_DATABASE_URL")
    cnb_database_url: str | None = os.getenv("CNB_DATABASE_URL")
    database_pool_size: Optional[int] = _parse_int(
        os.getenv("CA_DATABASE_POOL_SIZE"), 5
    )
    database_max_overflow: Optional[int] = _parse_int(
        os.getenv("CA_DATABASE_MAX_OVERFLOW"), 10
    )
    database_pool_timeout: Optional[int] = _parse_int(
        os.getenv("CA_DATABASE_POOL_TIMEOUT"), 30
    )
    database_echo: bool = _parse_bool(os.getenv("CA_DATABASE_ECHO"), False)

    # CityCatalyst integration - Service API key authentication and JWT token exchange
    # CC_BASE_URL is required in production for token refresh and inventory data access
    # CC_API_KEY is required to authenticate CA service with CityCatalyst
    # Token endpoint: POST /api/v1/internal/ca/user-token
    # Inventory endpoints: GET /api/v1/inventory/* with Bearer tokens
    cc_base_url: str | None = os.getenv("CC_BASE_URL")
    cc_api_key: str | None = os.getenv("CC_API_KEY")
    cc_oauth_client_id: str | None = os.getenv("CC_OAUTH_CLIENT_ID")
    cc_oauth_client_secret: str | None = os.getenv("CC_OAUTH_CLIENT_SECRET")
    cc_oauth_token_url: str | None = os.getenv("CC_OAUTH_TOKEN_URL")
    cnb_markdown_request_max_bytes: int = _parse_int(
        os.getenv("CNB_MARKDOWN_REQUEST_MAX_BYTES"), 20 * 1024 * 1024
    )
    cnb_structured_request_max_bytes: int = _parse_int(
        os.getenv("CNB_STRUCTURED_REQUEST_MAX_BYTES"), 20 * 1024 * 1024
    )

    def model_post_init(self, __context: Any) -> None:
        """Load non-secret OpenRouter and observability settings from llm_config.yaml."""
        self.openrouter_base_url = self.llm.api.openrouter.base_url
        self.openrouter_model = self.llm.models.orchestrator.name

        # LangSmith configuration: ONLY API key from .env, everything else from llm_config.yaml
        # No silent fallbacks - configuration must be explicit
        langsmith_cfg = None
        if self.llm.observability:
            langsmith_cfg = self.llm.observability.langsmith

        # Load configuration from llm_config.yaml ONLY
        if langsmith_cfg:
            if langsmith_cfg.project:
                self.langsmith_project = langsmith_cfg.project

            if langsmith_cfg.endpoint:
                self.langsmith_endpoint = langsmith_cfg.endpoint

            if langsmith_cfg.tracing_enabled is not None:
                self.langsmith_tracing_enabled = bool(langsmith_cfg.tracing_enabled)

        # Validate LangSmith configuration if tracing is enabled
        if self.langsmith_tracing_enabled:
            missing: list[str] = []
            if not self.langsmith_api_key:
                missing.append("LANGSMITH_API_KEY (.env)")
            if not self.langsmith_endpoint:
                missing.append("observability.langsmith.endpoint (llm_config.yaml)")
            if not self.langsmith_project:
                missing.append("observability.langsmith.project (llm_config.yaml)")

            if missing:
                logging.warning(
                    "LangSmith tracing disabled because the following required configuration values are missing: %s",
                    ", ".join(missing),
                )
                self.langsmith_tracing_enabled = False
                return

            # Surface configuration for LangSmith plus retained LANGCHAIN_* compatibility aliases.
            os.environ.setdefault("LANGSMITH_TRACING_V2", "true")
            os.environ.setdefault("LANGCHAIN_TRACING_V2", "true")

            if self.langsmith_project:
                os.environ.setdefault("LANGSMITH_PROJECT", self.langsmith_project)
                os.environ.setdefault("LANGCHAIN_PROJECT", self.langsmith_project)

            if self.langsmith_endpoint:
                os.environ.setdefault("LANGSMITH_ENDPOINT", self.langsmith_endpoint)
                os.environ.setdefault("LANGCHAIN_ENDPOINT", self.langsmith_endpoint)

            if self.langsmith_api_key:
                os.environ.setdefault("LANGSMITH_API_KEY", self.langsmith_api_key)
                os.environ.setdefault("LANGCHAIN_API_KEY", self.langsmith_api_key)


_settings: Settings | None = None


def _parse_cors_origins(env_value: str | None) -> List[str]:
    if not env_value:
        return [
            "http://localhost:8000",
            "http://localhost:3000",
        ]  # dev defaults for local frontends
    return [origin.strip() for origin in env_value.split(",") if origin.strip()]


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _load_environment()

        # Load LLM configuration from YAML
        llm_config = _load_llm_config()

        # Create settings with LLM config
        settings = Settings(llm=llm_config)
        settings.cors_origins = _parse_cors_origins(os.getenv("CA_CORS_ORIGINS"))
        _settings = settings
    return _settings
