"""Read the period, metrics and calculation a question asks for.

Every word is either recognised, on a short list of filler words, or reported as unread.
A verified figure is only given when nothing is left unread.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

_MAX_RANGE_YEARS = 15
_PREFIX = r"(?:FY|(?:fiscal|financial)(?:\s+year)?)[\s-]*'?\s?"
_YEAR = r"(?:(?:19|20)\d{2}|\d{2})"
_FULL_YEAR = r"(?:19|20)\d{2}"
_END = r"(?![\d.]*\d)"
_START = r"(?<![\w.,])"

_PART_YEAR_RE = re.compile(
    r"(?<!\w)(?:[1-4]Q|[12]H|9M)(?=\W|FY|\d|$)|Q[1-4](?!\d)|(?<!\w)H[12](?!\d)"
    r"|\b(?:quarter(?:ly|s)?|half[\s-]year(?:ly)?|first half|second half|nine months|six months"
    r"|monthly|TTM|LTM|trailing twelve months)\b",
    re.IGNORECASE,
)
# "FY2025-26" and "2025/26" name one fiscal year; "FY2022-2026" is a range.
_DASHED_RE = re.compile(
    rf"{_START}(?P<fy>{_PREFIX})?'?(?P<a>{_YEAR})\s?[-/\u2013\u2014]\s?(?:FY\s?)?'?(?P<b>{_YEAR}){_END}",
    re.IGNORECASE,
)
_RANGE_RE = re.compile(
    rf"{_START}(?:from\s+|between\s+)?(?P<fy>{_PREFIX})?'?(?P<a>{_YEAR})\s+"
    rf"(?:to|through|thru|until|till)\s+(?:{_PREFIX})?'?(?P<b>{_YEAR}){_END}",
    re.IGNORECASE,
)
_SPAN_RE = re.compile(
    rf"\bbetween\s+(?P<fy>{_PREFIX})?'?(?P<a>{_YEAR})\s+and\s+(?:{_PREFIX})?'?(?P<b>{_YEAR}){_END}",
    re.IGNORECASE,
)
_SINGLE_RE = re.compile(
    rf"{_START}(?:{_PREFIX}(?P<fy>{_YEAR})|'(?P<short>\d{{2}})|(?P<full>{_FULL_YEAR})){_END}",
    re.IGNORECASE,
)
_COUNTS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
_LAST_RE = re.compile(
    rf"\b(?:last|past|previous)\s+(\d{{1,2}}|{'|'.join(_COUNTS)})\s+(?:(?:fiscal|financial)\s+)?years?\b",
    re.IGNORECASE,
)
_SINCE_RE = re.compile(rf"\bsince\s+(?P<fy>{_PREFIX})?'?(?P<a>{_YEAR}){_END}", re.IGNORECASE)


def _full_year(raw: str) -> int:
    return int(raw) if len(raw) == 4 else 2000 + int(raw)


def _blank(text: str, match: re.Match[str]) -> str:
    return text[: match.start()] + " " * len(match.group(0)) + text[match.end() :]


@dataclass
class Period:
    years: list[str] = field(default_factory=list)
    is_range: bool = False
    part_year: str | None = None
    # Spans that end at the latest year on record, which only the library knows.
    last: int | None = None
    since: int | None = None
    notes: list[str] = field(default_factory=list)

    def resolve(self, latest: str, *, over_time: bool) -> list[str]:
        """Years of an open span. Growth over N years needs the year before them as its base."""
        end = int(latest[2:])
        if self.last:
            start = end - self.last + (0 if over_time else 1)
        elif self.since:
            start = self.since
        else:
            return self.years
        # A start after the latest year is asked for as it stands, so it is reported as missing.
        return [f"FY{y}" for y in range(start, max(start, end) + 1)]


def read_period(text: str) -> tuple[Period, str]:
    """Return the fiscal years named in `text`, and the text without them."""
    period = Period()
    years: list[int] = []

    while match := _PART_YEAR_RE.search(text):
        period.part_year = period.part_year or match.group(0)
        text = _blank(text, match)

    if match := _LAST_RE.search(text):
        count = _COUNTS.get(match[1].lower()) or int(match[1])
        if 1 < count <= _MAX_RANGE_YEARS:
            period.last, period.is_range = count, True
            text = _blank(text, match)
    elif (match := _SINCE_RE.search(text)) and (match["fy"] or len(match["a"]) == 4):
        period.since, period.is_range = _full_year(match["a"]), True
        text = _blank(text, match)

    for pattern in (_DASHED_RE, _RANGE_RE, _SPAN_RE):
        for match in list(pattern.finditer(text)):
            if not match["fy"] and len(match["a"]) == 2:
                continue
            first, last = _full_year(match["a"]), _full_year(match["b"])
            if not first < last <= first + _MAX_RANGE_YEARS:
                continue
            if pattern is _DASHED_RE and len(match["b"]) == 2 and last == first + 1:
                years.append(last)
                period.notes.append(f"{match.group(0).strip()} was read as FY{last}.")
            else:
                years.extend(range(first, last + 1))
                period.is_range = True
            text = _blank(text, match)

    for match in list(_SINGLE_RE.finditer(text)):
        years.append(_full_year(match["fy"] or match["short"] or match["full"]))
        text = _blank(text, match)

    period.years = [f"FY{y}" for y in sorted(set(years))]
    return period, text


def normalize_fiscal_year(raw: str) -> str:
    """Turn FY26, 2026 and 2025-26 into FY2026. Anything else is returned in capitals."""
    period, rest = read_period(re.sub(r"^\s*(\d{2})\s*$", r"FY\1", raw))
    if len(period.years) == 1 and not period.part_year and not rest.strip():
        return period.years[0]
    return raw.strip().upper()


_YOY = r"(?:yoy|year[\s-]+(?:over|on)[\s-]+year)"
_MOVED = r"fall|fell|fallen|rise|risen|rose|drop(?:ped)?"
_AND = r"\s+(?:and|&)\s+"
# Order matters: a longer phrase is read before the words inside it.
_PHRASES: list[tuple[tuple[str, ...], str]] = [
    (
        ("net_margin", "operating_margin"),
        rf"(?:net{_AND}operating|operating{_AND}net)\s+(?:profit\s+)?margins?",
    ),
    (("net_margin",), r"net\s+(?:(?:profit|income)\s+)?margins?"),
    (("operating_margin",), r"operating\s+(?:(?:profit|income)\s+)?margins?"),
    (("debt_to_equity",), r"(?:debt[\s-]+to[\s-]+equity|debt\s?/\s?equity|D/E)(?:\s+ratios?)?"),
    (("cagr",), r"cagr|compound(?:ed)?\s+annual\s+growth(?:\s+rate)?"),
    (("growth",), r"(?:percentage|percent|%)\s+(?:change|increase|decrease|growth)"),
    (
        ("growth",),
        rf"(?:(?:{_YOY}|annual)\s+)?(?:growth(?:\s+rate)?|grow|grew|grown|growing)",
    ),
    (("difference",), r"(?:(?:percentage|percent|%)\s+)?difference"),
    (
        ("change",),
        rf"(?:{_YOY}\s+)?change|changed|increased?|decreased?|declined?|{_MOVED}",
    ),
    (("yoy",), _YOY),
    (("operating_profit", "net_profit"), rf"(?:net{_AND}operating|operating{_AND}net)\s+profits?"),
    (("operating_profit",), r"operating\s+(?:profits?|income)"),
    (("net_profit",), r"net\s+(?:profits?|income|earnings)"),
    (("revenue",), r"(?:(?:total|net)\s+)?(?:revenues?|sales|turnover)(?:\s+from\s+operations)?|top[\s-]+line"),
    (("equity",), r"(?:total\s+)?(?:(?:share|stock)holders?'?s?'?\s+)?equity"),
    (("debt",), r"(?:total\s+)?debts?"),
]
_COMPILED = [
    (keys, re.compile(rf"(?<![\w&])(?:{pattern})(?!\w)", re.IGNORECASE))
    for keys, pattern in _PHRASES
]
METRICS = ("revenue", "operating_profit", "net_profit", "debt", "equity")
RATIOS = ("net_margin", "operating_margin", "debt_to_equity")
OPERATIONS = ("growth", "cagr", "change", "difference")

_FILLER = frozenset(
    re.findall(
        r"\S+",
        """a an the of in for to from and or is are was were be been do does did has have had how much
    many what whats which who tell me show give get find list display see please can could you i we
    want know need compute calculate explain report reports reported reporting filing filings
    fiscal financial year years annual annually yearly full company companies firm business
    figure figures number numbers value values amount amounts data result results
    information it its their they this that these those with by at on as among across between both
    each every versus vs v compare compared comparing comparison rank ranked ranking higher
    highest lower lowest larger largest bigger biggest smaller smallest better best worse worst
    most least top latest recent current currently now today trend trends over time trajectory
    history consolidated standalone basis crore crores lakh lakhs million millions billion
    billions trillion trillions thousand thousands ltd limited inc corp plc statement statements 10-k 20-f ended ending than according hi hello hey thanks thank s""",
    )
)
_TREND_RE = re.compile(
    r"\b(?:trends?|over time|trajectory|history|each year|every year|by year)\b", re.IGNORECASE
)
_LOWEST_RE = re.compile(r"\b(?:lower|lowest|smaller|smallest|least|worst|worse)\b", re.IGNORECASE)
_NEEDS_TWO_RE = re.compile(
    r"\b(?:compare|versus|vs|higher|highest|lower|lowest|larger|largest|smaller|smallest|biggest"
    r"|best|worst|top|rank)\b",
    re.IGNORECASE,
)
_CURRENCIES = {
    "USD": r"\bUSD\b|\bUS\s?\$|\b(?:US\s+)?dollars?\b",
    "INR": r"\bINR\b|\brupees?\b|\bRs\b|\u20b9",
    "EUR": r"\bEUR\b|\beuros?\b|\u20ac",
    "GBP": r"\bGBP\b|\bpounds?\b|\u00a3",
}
_SCALE_RE = re.compile(r"\b(lakhs?\s+crore|crore|lakh|thousand|million|billion|trillion)s?\b", re.IGNORECASE)
_STATEMENT_RE = re.compile(
    r"\b(?:(?:income|cash flow) statements?|balance sheets?|statements? of income)\b", re.IGNORECASE
)
_WORD_RE = re.compile(r"\d+-[A-Za-z](?!\w)|[^\W\d_][\w&'-]*|\d[\w,.]*")
FORECAST_WORDS = frozenset(
    {"will", "forecast", "forecasts", "predict", "prediction", "projected", "projection", "next"}
)
CAUSE_WORDS = frozenset(
    {"why", "reason", "reasons", "driver", "drivers", "drove", "impact", "caused", "cause"}
)


@dataclass
class Request:
    metrics: list[str] = field(default_factory=list)
    ratios: list[str] = field(default_factory=list)
    operations: list[str] = field(default_factory=list)
    currency: str | None = None
    scale: str | None = None
    total: bool = False
    says_year: bool = False
    ratio_over_time: bool = False
    bare_margin: bool = False
    bare_profit: bool = False
    trend: bool = False
    lowest: bool = False
    needs_two: bool = False
    unread: list[str] = field(default_factory=list)

    @property
    def asks_for_figure(self) -> bool:
        return bool(self.metrics or self.ratios)


def _ratio_over_time(text: str, found: list[tuple[int, int, str]]) -> bool:
    """True for "margin growth" and "change in margin", false for "growth and margin"."""
    ratios = [f for f in found if f[2] in RATIOS]
    for start, end, key in found:
        if key not in OPERATIONS:
            continue
        for ratio_start, ratio_end, _ in ratios:
            if ratio_end <= start and not text[ratio_end:start].strip():
                return True
            if end <= ratio_start and re.match(r"\s(?:in|of|between)\s\S", text[end:ratio_start + 1]):
                return True
    return False


def read_request(text: str) -> Request:
    """Read metrics and calculations from text whose companies and years are already removed."""
    request = Request(
        trend=bool(_TREND_RE.search(text)),
        lowest=bool(_LOWEST_RE.search(text)),
        needs_two=bool(_NEEDS_TWO_RE.search(text)),
        says_year=bool(re.search(r"\byear\b", text, re.IGNORECASE)),
        total=bool(re.search(r"\btotal\b", text, re.IGNORECASE)),
    )
    if scale := _SCALE_RE.search(text):
        request.scale = re.sub(r"lakhs?\s+", "lakh ", scale[1].lower())
    text = _STATEMENT_RE.sub(" ", text)
    original = text
    found: list[tuple[int, int, str]] = []
    for keys, pattern in _COMPILED:
        for match in list(pattern.finditer(text)):
            found.extend((match.start(), match.end(), key) for key in keys)
            text = _blank(text, match)
    for currency, pattern in _CURRENCIES.items():
        for match in list(re.finditer(pattern, text, re.IGNORECASE)):
            request.currency = currency
            text = _blank(text, match)

    keys = list(dict.fromkeys(key for _, _, key in sorted(found)))
    if "yoy" in keys and not set(keys) & set(OPERATIONS):
        keys.append("change")
    request.metrics = [k for k in keys if k in METRICS]
    request.ratios = [k for k in keys if k in RATIOS]
    request.operations = [k for k in keys if k in OPERATIONS]
    request.ratio_over_time = _ratio_over_time(original, found)

    words = [w.rstrip("'-.,") for w in _WORD_RE.findall(text)]
    if {w.lower() for w in words} & {"percent", "percentage"} or "%" in text:
        if "change" in request.operations:
            request.operations = [k for k in request.operations if k not in ("change", "growth")]
            request.operations.append("growth")
        if request.operations or request.ratios:
            words = [w for w in words if w.lower() not in ("percent", "percentage")]
        elif "%" in text:
            words.append("%")
    request.bare_margin = any(w.lower() in ("margin", "margins") for w in words)
    request.bare_profit = any(w.lower() in ("profit", "profits") for w in words)
    words = [re.sub(r"'s$", "", w) for w in words]
    request.unread = list(dict.fromkeys(w for w in words if w.lower() not in _FILLER))
    return request
