"""Optional LangGraph `StateGraph` adapter mirroring the V4 bounded workflow.

Activates once `langgraph` is installed (`pip install -e "backend[rag]"`).
When `langgraph` is not installed (lightweight laptop mode), `is_langgraph_available()`
returns False and callers use the identical pure-Python `ResearchWorkflow`.
"""

from __future__ import annotations

from typing import Any, TypedDict

from app.agents.workflow import ResearchWorkflow
from app.ingestion.store import MetadataStore
from app.schemas.documents import ResearchQueryRequest, ResearchQueryResponse


class GraphState(TypedDict, total=False):
    request: ResearchQueryRequest
    response: ResearchQueryResponse


def is_langgraph_available() -> bool:
    try:
        import langgraph.graph  # noqa: F401

        return True
    except ImportError:
        return False


def build_langgraph_app(store: MetadataStore, max_retries: int = 2) -> Any:
    """Compile a minimal typed LangGraph `StateGraph` wrapping `ResearchWorkflow`."""
    if not is_langgraph_available():
        raise RuntimeError(
            "langgraph is not installed. Install optional extras: pip install -e 'backend[rag]'"
        )
    from langgraph.graph import END, START, StateGraph  # type: ignore[import-not-found]

    wf = ResearchWorkflow(store=store, max_retries=max_retries)

    def run_node(state: GraphState) -> GraphState:
        return {"response": wf.run(state["request"])}

    graph = StateGraph(GraphState)
    graph.add_node("financial_research", run_node)
    graph.add_edge(START, "financial_research")
    graph.add_edge("financial_research", END)
    return graph.compile()
