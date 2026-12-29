"""Text questions: the passage about the topic should come first."""

import pytest
from app.reranking.reranker import drop_repeats
from app.retrieval.bm25 import BM25Retriever, stem, tokenize
from app.schemas.documents import ChunkEvidence


def passage(i, text, section="Body"):
    return ChunkEvidence(evidence_id=f"d:p{i}:s0", document_id="d", company="Tesla", fiscal_year="FY2025",
                         pdf_page_index=i, section=section, text=f"[{section}]\n{text}")


def test_filler_words_and_word_forms():
    assert tokenize("What does it say about the competition?") == ["compet"]
    assert len({stem(w) for w in ("competition", "competitive", "competitors", "compete")}) == 1
    assert stem("cash") == "cash" and stem("fy2025") == "fy2025"


def test_the_company_name_does_not_outrank_the_topic():
    search = BM25Retriever([
        passage(1, "Tesla Tesla Tesla vehicles are sold by Tesla through Tesla stores and Tesla online channels."),
        passage(2, "The worldwide automotive market is highly competitive, with many established manufacturers.", "Competition"),
        passage(3, "Our workforce gives Tesla an advantage over competitors when hiring skilled engineers.", "People"),
    ])
    assert search.search("What does Tesla say about competition?", companies=["Tesla"])[0].pdf_page_index == 2
    assert search.search("Tesla", companies=["Tesla"])


@pytest.mark.parametrize("copies", [2, 3])
def test_a_passage_repeated_from_another_year_is_shown_once(copies):
    same = [passage(i, "Supply of components may be disrupted by events outside our control.") for i in range(copies)]
    other = passage(9, "Export rules limit where advanced chips may be sold.")
    assert [c.pdf_page_index for c in drop_repeats([*same, other], 5)] == [0, 9]
