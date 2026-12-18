"""Optional real multi-node LangGraph orchestration of the shared research stages."""

from typing import Any, TypedDict

from app.agents.workflow import ResearchState, ResearchWorkflow
from app.ingestion.store import MetadataStore
from app.schemas.documents import ResearchQueryRequest, ResearchQueryResponse


class GraphState(TypedDict, total=False):
    request: ResearchQueryRequest
    state: ResearchState
    response: ResearchQueryResponse


def is_langgraph_available() -> bool:
    try:
        import langgraph.graph  # noqa: F401

        return True
    except ImportError:
        return False


def build_langgraph_app(store: MetadataStore, max_retries: int = 2, workflow=None) -> Any:
    if not is_langgraph_available():
        raise RuntimeError("Install backend[rag] to enable LangGraph.")
    from langgraph.graph import END, START, StateGraph

    wf = workflow or ResearchWorkflow(store, max_retries=max_retries)

    def plan(s):
        return {"state": wf.plan(s["request"])}

    def retrieve(s):
        wf.retrieve(s["state"])
        return {"state": s["state"]}

    def reason(s):
        wf.reason(s["state"])
        return {"state": s["state"]}

    def finalize(s):
        return {"response": wf.finalize(s["state"])}

    graph = StateGraph(GraphState)
    for name, node in [
        ("plan", plan),
        ("retrieve", retrieve),
        ("reason", reason),
        ("finalize", finalize),
    ]:
        graph.add_node(name, node)
    for a, b in [
        (START, "plan"),
        ("plan", "retrieve"),
        ("retrieve", "reason"),
        ("reason", "finalize"),
        ("finalize", END),
    ]:
        graph.add_edge(a, b)
    return graph.compile()
