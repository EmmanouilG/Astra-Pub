import re
from typing import Dict, List
from datetime import datetime
from statistical_synthesizer import OUTCOME_LABELS

# ============================================================
# ASTRA-PUB: QUALITY ENGINE — Objective 6
# Generates comprehensive audit trails and rationale logs
# ensuring full research reproducibility and ethical
# transparency across all pipeline phases.
#
# Outputs:
#   - Phase-by-phase audit trail
#   - Decision rationale log
#   - Methodological quality assessment
#   - Ethical transparency checklist
#   - Reproducibility score
#   - Risk flags and recommendations
#   - OSF-ready metadata
# ============================================================


# ============================================================
# QUALITY ASSESSMENT TOOLS PER RESEARCH TYPE
# ============================================================

QUALITY_TOOLS = {
    "SYSTEMATIC_REVIEW": {
        "tool":        "ROBIS",
        "full_name":   "Risk Of Bias In Systematic reviews",
        "domains": [
            "Study eligibility criteria",
            "Identification and selection of studies",
            "Data collection and study appraisal",
            "Synthesis and findings"
        ],
        "url": "https://www.robis-tool.info/"
    },
    "META_ANALYSIS": {
        "tool":        "ROBIS + GRADE",
        "full_name":   "ROBIS + Grading of Recommendations Assessment",
        "domains": [
            "Risk of bias in included studies",
            "Inconsistency (I²)",
            "Indirectness",
            "Imprecision",
            "Publication bias"
        ],
        "url": "https://www.gradeworkinggroup.org/"
    },
    "SCOPING_REVIEW": {
        "tool":        "JBI Checklist",
        "full_name":   "JBI Critical Appraisal Checklist",
        "domains": [
            "Clarity of research question",
            "Eligibility criteria",
            "Search strategy",
            "Data charting",
            "Synthesis"
        ],
        "url": "https://jbi.global/critical-appraisal-tools"
    },
    "UMBRELLA_REVIEW": {
        "tool":        "AMSTAR-2",
        "full_name":   "A Measurement Tool to Assess Systematic Reviews (version 2)",
        # AMSTAR-2 has 16 items (Shea et al., BMJ 2017), 7 of them critical
        # domains (items 2, 4, 7, 9, 11, 13, 15). The full list is reported in
        # the quality metadata; item 13 ("RoB considered in interpretation") is
        # a critical domain distinct from item 12 ("Impact of risk of bias").
        "domains": [
            "PICO components",
            "Protocol registration",
            "Study design justification",
            "Search strategy",
            "Duplicate selection",
            "Data extraction",
            "Excluded studies list",
            "Study characteristics",
            "Risk of bias",
            "Funding sources",
            "Meta-analysis methods",
            "Impact of risk of bias",
            "RoB considered in interpretation",
            "Heterogeneity",
            "Publication bias",
            "Conflicts of interest"
        ],
        "url": "https://amstar.ca/Amstar_Checklist.php"
    },
    "RCT": {
        "tool":        "Cochrane RoB 2",
        "full_name":   "Cochrane Risk of Bias tool version 2",
        "domains": [
            "Randomisation process",
            "Deviations from intended interventions",
            "Missing outcome data",
            "Measurement of the outcome",
            "Selection of the reported result"
        ],
        "url": "https://sites.google.com/site/riskofbiastool/"
    },
    # A cohort study estimates the effect of an EXPOSURE, so the matching
    # Cochrane-family tool is ROBINS-E (Higgins et al., Environ Int 2024;
    # 186:108602), not ROBINS-I (which is for interventions). Domains as
    # read from the PMC full text, 2026-12-15.
    "COHORT_STUDY": {
        "tool":        "ROBINS-E",
        "full_name":   "Risk Of Bias In Non-randomised Studies - of Exposures",
        "domains": [
            "Confounding",
            "Measurement of the exposure",
            "Selection of participants into the study (or into the analysis)",
            "Post-exposure interventions",
            "Missing data",
            "Measurement of the outcome",
            "Selection of the reported result"
        ],
        "url": "https://www.riskofbias.info/welcome/robins-e-tool"
    }
}


# ============================================================
# STEP 1: BUILD PHASE AUDIT TRAIL
# ============================================================
# Everything below is read from the saved project. A step is COMPLETE only when
# the researcher completed it, dates are the saved ones, and whatever was not
# recorded is reported as not recorded.

# Research types that perform a systematic literature search + screening.
# Primary-study types (RCT, COHORT_STUDY) collect their own data instead, so
# "screening" concepts (PICO inclusion/exclusion, PROSPERO) do not apply to them.
REVIEW_TYPES = {"SYSTEMATIC_REVIEW", "META_ANALYSIS", "SCOPING_REVIEW", "UMBRELLA_REVIEW"}

DATABASE_LABELS = {
    "pubmed": "PubMed", "semantic_scholar": "Semantic Scholar", "scopus": "Scopus",
    "cochrane": "Cochrane Library", "openalex": "OpenAlex", "europe_pmc": "Europe PMC",
    "crossref": "Crossref", "lens": "Lens.org", "web_of_science": "Web of Science",
    "eric": "ERIC", "arxiv": "arXiv", "embase": "Embase", "cinahl": "CINAHL", "psycinfo": "PsycINFO",
}

# Short names for the fields of the trial, cohort and overlap steps.
FIELD_LABELS = {
    "primaryMethod": "Primary analysis method", "itt": "Intention-to-treat", "perProtocol": "Per-protocol analysis",
    "missingData": "Missing data", "subgroups": "Subgroup analyses",
    "whoIsBlinded": "Who is blinded", "method": "Method", "unblindingProcedure": "Unblinding procedure",
    "biasDiscussion": "Bias discussion", "inclusion": "Inclusion criteria", "exclusion": "Exclusion criteria",
    "setting": "Setting", "experimental": "Experimental arm", "control": "Control arm", "procedures": "Procedures",
    "fidelity": "Fidelity", "primary": "Primary outcome", "secondary": "Secondary outcomes",
    "tools": "Measurement tools", "timepoints": "Time points", "sequenceGeneration": "Sequence generation",
    "allocationRatio": "Allocation ratio", "stratification": "Stratification", "concealment": "Allocation concealment",
    "effectSize": "Effect size", "alpha": "Alpha", "power": "Power", "sampleSize": "Sample size",
    "attrition": "Attrition", "software": "Software", "recruitmentDates": "Recruitment dates",
    "stoppingReason": "Reason for stopping", "lossReasonsIntervention": "Losses, intervention arm",
    "lossReasonsComparator": "Losses, comparator arm", "baseline": "Baseline data", "harms": "Harms",
    "ancillary": "Ancillary analyses", "identified": "Confounders identified", "measurement": "Measurement",
    "controlMethod": "Control method", "residual": "Residual confounding", "designType": "Study design",
    "dataSources": "Data sources", "studyPeriod": "Study period", "definition": "Definition",
    "categories": "Categories", "misclassification": "Misclassification", "ascertainment": "Ascertainment",
    "followUp": "Follow-up", "lossToFollowUp": "Loss to follow-up", "eligibility": "Eligibility",
    "sourcePopulation": "Source population", "recruitment": "Recruitment", "numbers": "Numbers",
    "primaryStudies": "Primary studies", "overlapMatrix": "Overlap matrix", "ccaScore": "CCA",
    "interpretation": "Interpretation",
}


def _txt(value, limit: int = 220) -> str:
    """A saved value as one short line ('' when there is nothing)."""
    if value is None or isinstance(value, (dict, bool)):
        return ""
    if isinstance(value, list):
        value = "; ".join(str(v) for v in value if v not in (None, "") and not isinstance(v, (dict, list)))
    line = re.sub(r"\s+", " ", str(value)).strip()
    return line if len(line) <= limit else line[:limit - 1].rstrip() + "…"


def _obj(value) -> Dict:
    return value if isinstance(value, dict) else {}


def _rows(value) -> List:
    return value if isinstance(value, list) else []


def _db_names(ids) -> str:
    return ", ".join(DATABASE_LABELS.get(str(i), str(i)) for i in _rows(ids))


def _criteria(screening: Dict):
    """(inclusion, exclusion) lists, as saved by the screening step."""
    old = _obj(screening.get("screening_criteria"))
    inc = screening.get("inclusionCriteria") or old.get("inclusion_criteria")
    exc = screening.get("exclusionCriteria") or old.get("exclusion_criteria")
    return ([c for c in _rows(inc) if _txt(c)], [c for c in _rows(exc) if _txt(c)])


def _method(synthesizer: Dict) -> str:
    return _txt(_obj(synthesizer.get("customisation")).get("primary_method_confirmed")
                or _obj(synthesizer.get("base_plan")).get("primary_method"), 400)


def _method_reason(synthesizer: Dict) -> str:
    return _txt(_obj(synthesizer.get("base_plan")).get("rationale")
                or _obj(synthesizer.get("customisation")).get("primary_method_rationale"), 600)


def _outcome_kind(synthesizer: Dict) -> str:
    return _obj(synthesizer.get("customisation")).get("outcome_type") or ""


def _outcome_label(synthesizer: Dict) -> str:
    return OUTCOME_LABELS.get(_outcome_kind(synthesizer), "")


def _reference_state(data: Dict) -> Dict:
    """What is known about the check of the manuscript's reference list."""
    rep    = _obj(data.get("reporting"))
    listed = str(_obj(rep.get("sections")).get("references") or "").strip()
    check  = _obj(rep.get("referenceCheck"))
    counts = _obj(check.get("counts"))
    done   = bool(listed and counts.get("total") and not check.get("failed"))
    return {"listed": bool(listed), "failed": bool(check.get("failed")), "counts": counts if done else {},
            "current": done and str(check.get("text") or "").strip() == listed}


def _step_facts(key: str, data: Dict):
    """(recorded, missing) for the data saved under one step key."""
    d, rec, miss = _obj(data.get(key)), [], []

    def add(label, value, required=True, limit=220):
        line = _txt(value, limit)
        if line:
            rec.append(f"{label}: {line}")
        elif required:
            miss.append(label)

    if not d:
        return rec, miss

    if key == "pico":
        add("Research question", d.get("question"), limit=400)
        for field, label in (("P", "Population"), ("I", "Intervention, exposure or concept"),
                             ("C", "Comparator or context"), ("O", "Outcome")):
            add(label, d.get(field), required=field == "P")
    elif key == "registration":
        number = d.get("registrationNumber") or d.get("altRegistrationNumber")
        if number:
            add("Registration number", number)
            add("Registry", d.get("registryName") or ("PROSPERO" if d.get("path") == "prospero" else ""))
            add("Registration date", d.get("registrationDate"))
        else:
            rec.append("Not registered")
            if not _txt(d.get("justification") or d.get("skipReason")):
                miss.append("Reason for not registering")
    elif key == "search":
        dbs, strings = _rows(d.get("databases")), _obj(d.get("searchStrings"))
        add("Databases", _db_names(dbs))
        add("Keywords", d.get("keywords"))
        written = [b for b in dbs if _txt(strings.get(b))]
        if dbs:
            rec.append(f"Search strings saved: {len(written)} of {len(dbs)} databases")
            if len(written) < len(dbs):
                miss.append("Search string for " + _db_names([b for b in dbs if b not in written]))
        filters = _obj(d.get("filters"))
        for field, label in (("dateRange", "Date limit"), ("language", "Language limit"), ("studyTypes", "Study types")):
            add(label, filters.get(field), required=False)
    elif key == "literature":
        counts = _obj(d.get("dbCounts"))
        add("Records per database", ", ".join(f"{DATABASE_LABELS.get(k, k)} {v}" for k, v in counts.items() if v not in (None, "")))
        dates = _obj(d.get("searchDates"))
        add("Search dates", " to ".join(x for x in (_txt(dates.get("from")), _txt(dates.get("to"))) if x))
        if d.get("totalIdentified"):
            rec.append(f"Records identified: {d.get('totalIdentified')}; duplicates removed: {d.get('duplicatesRemoved') or 0}")
        else:
            miss.append("Number of records identified")
    elif key == "screening":
        inc, exc = _criteria(d)
        rec.append(f"Criteria: {len(inc)} inclusion, {len(exc)} exclusion")
        if not inc:
            miss.append("Inclusion criteria")
        if not exc:
            miss.append("Exclusion criteria")
        if d.get("titleAbstractScreened"):
            rec.append(f"Screened {d.get('titleAbstractScreened')}, full texts assessed {d.get('fullTextAssessed') or 0}, "
                       f"included {d.get('finalIncluded') or 0}")
        else:
            miss.append("Screening numbers")
        if d.get("fullTextExcluded"):
            add("Reasons for full-text exclusion", d.get("exclusionReasons"))
        if d.get("singleReviewer"):
            rec.append("One reviewer screened the records")
        add("Screening tool", d.get("screeningTool"), required=False)
    elif key == "extraction":
        fields, studies = _rows(d.get("fields")), _rows(d.get("studies"))
        if fields:
            rec.append(f"Fields: {len(fields)}")
        else:
            miss.append("Extraction fields")
        if studies or d.get("studyCount"):
            rec.append(f"Entries: {d.get('studyCount') or len(studies)}")
        else:
            miss.append("Extracted data")
    elif key == "quality":
        add("Tool", d.get("toolLabel") or d.get("customTool") or d.get("tool"))
        studies = _rows(d.get("studies"))
        judged = sum(1 for s in studies if _txt(_obj(s).get("overallJudgement")))
        if studies:
            rec.append(f"Judged: {judged} of {len(studies)}")
        else:
            miss.append("Judgements")
        add("Overall judgement", d.get("overallJudgement"))
    elif key == "synthesizer":
        add("Primary method", _method(d), limit=400)
        if _outcome_kind(d) != "not_applicable":
            add("Outcome type", _outcome_label(d))
        add("Software", _obj(d.get("customisation")).get("recommended_software"))
        if _txt(d.get("r_code_template")):
            rec.append("R code template saved")
    elif key == "reporting":
        written = [k for k, v in _obj(d.get("sections")).items() if _txt(v)]
        if written:
            rec.append(f"Manuscript sections written: {', '.join(written)}")
        else:
            miss.append("Manuscript text")
        items = _rows(d.get("authorChecklistFull"))
        if items:
            rec.append(f"Reporting checklist: {sum(1 for i in items if _obj(i).get('checked'))} of {len(items)} items ticked")
        ref = _reference_state(data)
        if ref["counts"]:
            c = ref["counts"]
            rec.append(f"Manuscript references checked: {c.get('total', 0)} (verified {c.get('verified', 0)}, "
                       f"details differ {c.get('check', 0)}, not found {c.get('not_found', 0)}, not checked {c.get('not_checked', 0)})")
            if not ref["current"]:
                miss.append("Check of the reference list after its last change")
        elif ref["failed"]:
            miss.append("Check of the reference list (the check service could not be reached)")
        else:
            miss.append("Check of the reference list" if ref["listed"] else "Reference list")
    elif key == "packager":
        rec.append("Submission package assembled")
    else:
        # Trial, cohort and overlap steps: plain text fields typed by the researcher.
        for field, value in d.items():
            if field in FIELD_LABELS:
                add(FIELD_LABELS[field], value)
            elif field == "outcomes" and isinstance(value, list):
                named = [o for o in value if any(_txt(v) for v in _obj(o).values())]
                if named:
                    rec.append(f"Outcome results entered: {len(named)}")
                else:
                    miss.append("Outcome results")
    if _rows(d.get("user_edits")):
        rec.append(f"Edits by the researcher: {len(d['user_edits'])}")
    return rec, miss


def _step_reason(key: str, data: Dict) -> str:
    """The reason the researcher (or the plan they confirmed) gives, if any."""
    d = _obj(data.get(key))
    if key == "synthesizer":
        return _method_reason(d)
    fields = {"pico": ["valueStatement"], "registration": ["justification", "skipReason"],
              "literature": ["dedupNotes", "notes"], "quality": ["highRiskHandling", "notes"]}
    for field in fields.get(key, ["justification", "notes", "user_notes"]):
        if _txt(d.get(field)):
            return _txt(d.get(field), 600)
    return ""


def build_phase_audit_trail(project: Dict) -> List[Dict]:
    """
    One entry per phase of the project: the preparation (idea, innovation audit,
    reference check, databases, research type) and then every step of the chosen
    research type.
    """
    data    = _obj(project.get("data"))
    log     = _obj(project.get("stepLog"))
    reviews = _obj(project.get("reviews"))
    summary = _obj(_obj(data.get("dialogue")).get("summary"))
    audit, gate = _obj(data.get("audit")), _obj(data.get("gatekeeper"))
    dbs, book   = _obj(data.get("databases")), _obj(data.get("playbook"))
    title  = _txt(summary.get("title") or project.get("title"))
    phases = []

    def entry(name, key, started, complete, recorded, missing, reason, made_by, step=None, at=None, note=None):
        review = _obj(reviews.get(str(step))) if step else {}
        phases.append({
            "phase":        len(phases) + 1,
            "step":         step,
            "name":         name,
            "status":       "COMPLETE" if complete else "IN PROGRESS" if started else "NOT STARTED",
            "completed_at": at,                                     # ms, or None = not recorded
            "saved_at":     _obj(log.get(key)).get("lastSaved"),    # ms, or None = not recorded
            "date_note":    note,
            "recorded":     recorded,
            "missing":      missing,
            "rationale":    reason or ("No reason was recorded." if started else ""),
            "made_by":      made_by,
            "review":       {"verdict": review.get("verdict"), "at": review.get("timestamp")} if review.get("verdict") else None,
        })

    def first(key):
        return _obj(log.get(key)).get("firstSaved")

    # ── Preparation ──
    rec = [f"Title: {title}"] if title else []
    for field, label in (("keywords", "Keywords"), ("goal", "Goal")):
        if _txt(summary.get(field)):
            rec.append(f"{label}: {_txt(summary.get(field))}")
    entry("Research idea", "dialogue", bool(summary), bool(_rows(summary.get("keywords"))), rec,
          [] if summary else ["Research idea"], _txt(summary.get("value"), 600),
          "Researcher, in dialogue with Astra-Pub", at=first("dialogue"))

    has_audit, rec = isinstance(audit.get("innovation_score"), (int, float)), []
    if has_audit:
        rec = [f"Innovation score: {audit['innovation_score']}%", f"Papers found: {audit.get('papers_found', 0)}"]
        if _rows(audit.get("databases_searched")):
            rec.append(f"Databases searched: {_db_names(audit['databases_searched'])}")
        if _rows(audit.get("failed_databases")):
            rec.append(f"Databases that did not answer: {_db_names(audit['failed_databases'])}")
        rec.append(f"Suggestions for a more original question: {len(_rows(audit.get('innovation_fields')))}")
    entry("Innovation audit", "audit", has_audit, has_audit, rec, [] if has_audit else ["Innovation audit"],
          _txt(audit.get("assessment"), 600), "Astra-Pub (AI assessment of the papers found)", at=first("audit"))

    pv, rec, miss = _obj(gate.get("paper_verification")), [], []
    if pv:
        rec = [f"Papers checked: {pv.get('checked', pv.get('total_papers', 0))}", f"Verified: {pv.get('verified', 0)}",
               f"Not verified: {pv.get('unverified', 0)}"]
        if pv.get("not_checked"):
            rec.append(f"Not checked because off-topic: {pv['not_checked']}")
        if pv.get("author_mismatch"):
            rec.append(f"Different author in the record: {pv['author_mismatch']}")
    elif gate.get("_failed"):
        miss = ["Check of the papers (the check service could not be reached; the researcher continued without it)"]
    else:
        miss = ["Check of the papers"]
    entry("Reference check of the papers found", "gatekeeper", bool(pv), bool(pv), rec, miss,
          "Each paper is matched with CrossRef or Europe PMC by DOI or title, and by author." if pv else "",
          "Astra-Pub (CrossRef and Europe PMC)", at=first("gatekeeper"),
          note=f"{gate['generated_at']} (server time)" if gate.get("generated_at") and not log.get("gatekeeper") else None)

    chosen = _rows(dbs.get("selectedDatabases"))
    rec = [f"Databases: {_db_names(chosen)}",
           f"Papers selected: {dbs.get('selectedPapersCount', len(_rows(dbs.get('selectedPapers'))))}"] if chosen else []
    entry("Databases and papers", "databases", bool(chosen), bool(chosen), rec,
          [] if chosen else ["Database selection"], "", "Researcher", at=first("databases"))

    typed = bool(book.get("research_id"))
    rec = [f"Research type: {book.get('research_label')}", f"Reporting standard: {book.get('checklist')}"] if typed else []
    if typed and book.get("framework_label"):
        rec.append(f"Framework: {book['framework_label']}")
    entry("Research type", "playbook", typed, typed, rec, [] if typed else ["Research type"], "", "Researcher",
          at=first("playbook"))

    # ── The steps of the research type ──
    done, done_at = set(_rows(project.get("completedSteps"))), _obj(project.get("completedAt"))
    for s in _rows(project.get("steps")):
        key, n  = s.get("dataKey"), s.get("number")
        started = bool(_obj(data.get(key)))
        rec, miss = _step_facts(key, data) if started else ([], [])
        entry(s.get("label") or f"Step {n}", key, started, n in done, rec, miss, _step_reason(key, data),
              "Researcher, with Astra-Pub", step=n, at=done_at.get(str(n)) if n in done else None)
    return phases


# ============================================================
# STEP 2: GENERATE DECISION RATIONALE LOG
# ============================================================

def generate_rationale_log(project: Dict) -> List[Dict]:
    """
    The decisions found in the project, each with the reason that was recorded.
    A decision without a reason says so; nothing is filled in.
    """
    data = _obj(project.get("data"))
    step_of, label_of = {}, {}
    for s in _rows(project.get("steps")):
        step_of.setdefault(s.get("dataKey"), s.get("number"))
        label_of.setdefault(s.get("dataKey"), s.get("label"))
    decisions = []

    def add(category, decision, reason, made_by, key=None, evidence="", at=None):
        decisions.append({
            "decision_id": f"D{len(decisions) + 1:03d}",
            "category":    category,
            "decision":    decision,
            "rationale":   _txt(reason, 600) or "No reason was recorded.",
            "evidence":    evidence,
            "made_by":     made_by,
            "step":        step_of.get(key),
            "at":          at,
        })

    summary = _obj(_obj(data.get("dialogue")).get("summary"))
    audit, gate, book = _obj(data.get("audit")), _obj(data.get("gatekeeper")), _obj(data.get("playbook"))
    if summary:
        add("Research scope", f"Research title: {_txt(summary.get('title') or project.get('title'))}", summary.get("goal"), "Researcher")
    if isinstance(audit.get("innovation_score"), (int, float)):
        add("Innovation", f"Innovation score: {audit['innovation_score']}%", audit.get("assessment"), "Astra-Pub (AI)",
            evidence=f"{audit.get('papers_found', 0)} papers from {_db_names(audit.get('databases_searched')) or 'databases not recorded'}")
    if gate.get("_failed"):
        add("Reference check", "Continued without the check of the papers found", "The check service could not be reached.", "Researcher")
    if book.get("research_id"):
        add("Methodology", f"Research type: {book.get('research_label')} ({book.get('checklist')})", "", "Researcher")

    pico = _obj(data.get("pico"))
    if _txt(pico.get("question")):
        add("Research question", _txt(pico.get("question"), 400), pico.get("valueStatement"), "Researcher, with Astra-Pub", "pico")
    reg = _obj(data.get("registration"))
    if reg:
        number = _txt(reg.get("registrationNumber") or reg.get("altRegistrationNumber"))
        add("Registration", f"Registered: {number}" if number else "Not registered",
            reg.get("justification") or reg.get("skipReason"), "Researcher", "registration")
    search = _obj(data.get("search"))
    if _rows(search.get("databases")):
        limits = _obj(search.get("filters"))
        limits = [f"{name}: {_txt(limits.get(field))}" for field, name in
                  (("dateRange", "Dates"), ("language", "Language"), ("studyTypes", "Study types")) if _txt(limits.get(field))]
        add("Search", f"Databases for the search: {_db_names(search['databases'])}", search.get("notes"), "Researcher", "search",
            evidence="; ".join(limits))
    lit = _obj(data.get("literature"))
    if lit.get("totalIdentified"):
        add("Deduplication", f"{lit.get('duplicatesRemoved') or 0} duplicates removed from {lit['totalIdentified']} records",
            lit.get("dedupNotes"), "Researcher", "literature")
    scr = _obj(data.get("screening"))
    inc, exc = _criteria(scr)
    if inc or exc:
        add("Eligibility", f"{len(inc)} inclusion and {len(exc)} exclusion criteria", scr.get("notes"),
            "Researcher, with Astra-Pub", "screening", evidence=f"Include: {_txt(inc, 300)} | Exclude: {_txt(exc, 300)}")
    qual = _obj(data.get("quality"))
    if _txt(qual.get("toolLabel") or qual.get("tool")):
        add("Risk of bias", f"Tool: {_txt(qual.get('toolLabel') or qual.get('tool'))}; overall: {_txt(qual.get('overallJudgement')) or 'not recorded'}",
            qual.get("highRiskHandling") or qual.get("notes"), "Researcher", "quality")

    # Trial, cohort and overlap steps: the design choices typed by the researcher.
    for key, d in data.items():
        if not re.match(r"^(rct|cohort)[A-Z]|^umbrellaOverlap$", key) or not _obj(d):
            continue
        rec, _ = _step_facts(key, data)
        if rec:
            add(label_of.get(key) or key, _txt(rec[0], 400), _step_reason(key, data), "Researcher, with Astra-Pub", key,
                evidence=_txt(rec[1:], 620))

    syn = _obj(data.get("synthesizer"))
    if _method(syn):
        confirmed = _obj(syn.get("checks")).get("methodConfirmed")
        add("Statistical analysis", f"Primary method: {_method(syn)}", _method_reason(syn),
            "Astra-Pub plan, confirmed by the researcher" if confirmed else "Astra-Pub plan, not yet confirmed", "synthesizer",
            evidence="" if _outcome_kind(syn) == "not_applicable" else f"Outcome type: {_outcome_label(syn) or 'not recorded'}")

    # Every edit that the app logged, with its own date.
    for key, name in (("synthesizer", "Analysis plan"), ("packager", "Submission package")):
        for e in _rows(_obj(data.get(key)).get("user_edits")):
            e = _obj(e)
            add(f"{name}: edit", f"Changed {str(e.get('field', 'a field')).replace('_', ' ')} to: {_txt(e.get('newValue')) or '(empty)'}",
                e.get("reason"), "Researcher", key, evidence=f"Before: {_txt(e.get('oldValue')) or '(empty)'}", at=e.get("timestamp"))
    return decisions


# ============================================================
# STEP 3: ETHICAL TRANSPARENCY CHECKLIST
# ============================================================

def build_ethics_checklist(research_type: str, confirmed: Dict = None) -> List[Dict]:
    """
    Builds an ethical transparency checklist tailored to the research type.
    `confirmed` holds the items the researcher has ticked.
    """
    # A completed RCT (CONSORT) has the same trial ethics requirements as the
    # RCT protocol (registration, consent, DMC, harms monitoring).
    if research_type == "RCT_COMPLETED":
        research_type = "RCT"
    common = [
        {"item": "Research question pre-registered before data collection/screening", "required": True,  "status": "PENDING"},
        {"item": "Conflict of interest statement prepared", "required": True,  "status": "PENDING"},
        {"item": "Funding sources disclosed", "required": True,  "status": "PENDING"},
        {"item": "Author contributions documented (CRediT taxonomy)", "required": True,  "status": "PENDING"},
        {"item": "Data availability statement prepared", "required": True,  "status": "PENDING"},
        {"item": "AI assistance disclosed in manuscript", "required": True,  "status": "PENDING"},
    ]

    specific = {
        "RCT": [
            {"item": "Ethics approval obtained (IRB/IEC reference number)", "required": True,  "status": "PENDING"},
            {"item": "Trial registered on ClinicalTrials.gov BEFORE recruitment", "required": True,  "status": "PENDING"},
            {"item": "Informed consent process documented", "required": True,  "status": "PENDING"},
            {"item": "Data monitoring committee established (if applicable)", "required": False, "status": "PENDING"},
            {"item": "Participant safety monitoring plan in place", "required": True,  "status": "PENDING"},
        ],
        "COHORT_STUDY": [
            {"item": "Ethics approval obtained", "required": True,  "status": "PENDING"},
            {"item": "Data privacy compliance confirmed (GDPR/HIPAA)", "required": True,  "status": "PENDING"},
            {"item": "Informed consent obtained or waiver documented", "required": True,  "status": "PENDING"},
        ],
        "SYSTEMATIC_REVIEW": [
            {"item": "Protocol registered on PROSPERO before screening (strongly recommended; otherwise state not registered — PRISMA 2020 Item 24a)", "required": False,  "status": "PENDING"},
            {"item": "Deviations from protocol documented", "required": True,  "status": "PENDING"},
            {"item": "Two independent reviewers used for screening", "required": True,  "status": "PENDING"},
        ],
        "META_ANALYSIS": [
            {"item": "Protocol registered on PROSPERO before screening (strongly recommended; otherwise state not registered — PRISMA 2020 Item 24a)", "required": False,  "status": "PENDING"},
            {"item": "Publication bias assessed and reported", "required": True,  "status": "PENDING"},
            {"item": "Individual patient data (IPD) permissions if applicable", "required": False, "status": "PENDING"},
        ],
        "SCOPING_REVIEW": [
            {"item": "Scoping review protocol published or registered", "required": False, "status": "PENDING"},
            {"item": "Grey literature search documented", "required": True,  "status": "PENDING"},
        ],
        "UMBRELLA_REVIEW": [
            {"item": "Protocol registered before searching", "required": True,  "status": "PENDING"},
            {"item": "Permissions from original review authors if needed", "required": False, "status": "PENDING"},
        ]
    }

    type_items = specific.get(research_type, [])
    return [{**i, "status": "CONFIRMED" if (confirmed or {}).get(i["item"]) else "PENDING"} for i in common + type_items]


# ============================================================
# STEP 4: CALCULATE REPRODUCIBILITY SCORE
# ============================================================

# What another researcher needs in order to repeat a primary study:
# (label, step data key, field). Reviews are handled in _method_items.
TRIAL_ITEMS = [
    ("Eligibility criteria", "rctEligibility", "inclusion"), ("Intervention", "rctInterventions", "experimental"),
    ("Comparator", "rctInterventions", "control"), ("Primary outcome", "rctOutcomes", "primary"),
    ("Measurement tools", "rctOutcomes", "tools"), ("Sample size", "rctSamplesize", "sampleSize"),
    ("Sequence generation", "rctRandomisation", "sequenceGeneration"),
    ("Allocation concealment", "rctRandomisation", "concealment"), ("Blinding", "rctBlinding", "whoIsBlinded"),
]
COHORT_ITEMS = [
    ("Study design", "cohortDesign", "designType"), ("Setting", "cohortDesign", "setting"),
    ("Eligibility", "cohortParticipants", "eligibility"), ("Exposure definition", "cohortExposure", "definition"),
    ("Exposure measurement", "cohortExposure", "measurement"), ("Outcome definition", "cohortOutcomes", "definition"),
    ("Follow-up", "cohortOutcomes", "followUp"), ("Confounders", "cohortConfounders", "identified"),
    ("Control of confounding", "cohortConfounders", "controlMethod"),
]


def _method_items(research_type: str, data: Dict) -> List:
    """(label, recorded?) for the methods another researcher needs."""
    if research_type not in REVIEW_TYPES:
        items = COHORT_ITEMS if research_type == "COHORT_STUDY" else TRIAL_ITEMS
        if research_type == "RCT_COMPLETED":
            items = items + [("Harms", "rctResults", "harms")]
        return [(label, bool(_txt(_obj(data.get(key)).get(field)))) for label, key, field in items]
    search, lit, scr = _obj(data.get("search")), _obj(data.get("literature")), _obj(data.get("screening"))
    extraction, dates = _obj(data.get("extraction")), _obj(lit.get("searchDates"))
    dbs, strings = _rows(search.get("databases")), _obj(search.get("searchStrings"))
    inc, exc = _criteria(scr)
    screened = bool(scr.get("titleAbstractScreened"))
    items = [
        ("Search string for every database", bool(dbs) and all(_txt(strings.get(b)) for b in dbs)),
        ("Search dates", bool(_txt(dates.get("from")) or _txt(dates.get("to")))),
        ("Records per database", any(_obj(lit.get("dbCounts")).values())),
        ("Inclusion criteria", bool(inc)),
        ("Exclusion criteria", bool(exc)),
        ("Screening numbers", screened),
        ("Reasons for full-text exclusion", screened and (not scr.get("fullTextExcluded") or bool(_txt(scr.get("exclusionReasons"))))),
        ("Data extraction", bool(_rows(extraction.get("studies")) or extraction.get("studyCount"))),
    ]
    if research_type != "SCOPING_REVIEW":   # appraisal is optional in PRISMA-ScR
        items.append(("Risk-of-bias judgements", bool(_rows(_obj(data.get("quality")).get("studies")))))
    return items


def calculate_reproducibility_score(project: Dict, phase_trail: List[Dict], ethics_checklist: List[Dict],
                                    research_type: str = "SYSTEMATIC_REVIEW") -> Dict:
    """
    How much of what is needed to repeat the research is recorded, as a share of
    what applies to the research type. It measures documentation only, not the
    quality of the research. An empty project scores 0.
    """
    data, breakdown = _obj(project.get("data")), []

    def part(part_id, category, weight, done, total, note, missing=None):
        breakdown.append({"id": part_id, "category": category, "max": weight, "note": note, "missing": missing or [],
                          "score": round(weight * done / total, 1) if total else 0})

    def part_items(part_id, category, weight, items):
        ok = sum(1 for _, found in items if found)
        part(part_id, category, weight, ok, len(items), f"{ok} of {len(items)}", [label for label, found in items if not found])

    part_items("steps", "Steps completed", 25,
               [(p["name"], p["status"] == "COMPLETE") for p in phase_trail if p.get("step")])
    part_items("methods", "Methods another researcher needs", 25, _method_items(research_type, data))
    part_items("references", "References checked", 15, [
        ("Papers found in the innovation audit", bool(_obj(_obj(data.get("gatekeeper")).get("paper_verification")))),
        ("Reference list of the manuscript", _reference_state(data)["current"])])

    if research_type == "RCT":   # a trial protocol has its own analysis step
        plan  = _obj(data.get("rctAnalysis"))
        items = [("Primary method", bool(_txt(plan.get("primaryMethod")))), ("Analysis population", bool(_txt(plan.get("itt")))),
                 ("Missing data", bool(_txt(plan.get("missingData"))))]
    else:
        syn   = _obj(data.get("synthesizer"))
        items = [("Primary method", bool(_method(syn))), ("Reason for the method", bool(_method_reason(syn))),
                 ("Analysis code", bool(_txt(syn.get("r_code_template")))),
                 ("Confirmation by the researcher", bool(_obj(syn.get("checks")).get("methodConfirmed")))]
        if _outcome_kind(syn) != "not_applicable":
            items.insert(1, ("Outcome type", bool(_outcome_label(syn))))
    part_items("analysis", "Analysis plan", 15, items)

    # A cohort study has no registration step in the app, so it is left out there.
    if any(s.get("dataKey") == "registration" for s in _rows(project.get("steps"))):
        reg    = _obj(data.get("registration"))
        number = bool(_txt(reg.get("registrationNumber") or reg.get("altRegistrationNumber")))
        reason = bool(_txt(reg.get("justification")))
        part("registration", "Registration", 10, 2 if number else 1 if reason else 0, 2,
             "Registered" if number else "Not registered, reason recorded" if reason else "Nothing recorded",
             [] if number else ["Registration number"])

    required = [e for e in ethics_checklist if e.get("required")]
    ticked   = sum(1 for e in required if e.get("status") == "CONFIRMED")
    part("ethics", "Ethics and transparency", 10, ticked, len(required), f"{ticked} of {len(required)} confirmed")

    top   = sum(b["max"] for b in breakdown)
    score = round(100 * sum(b["score"] for b in breakdown) / top)
    grade, color = (("Most of it is recorded", "green") if score >= 80 else
                    ("Partly recorded", "yellow") if score >= 60 else ("Little is recorded", "red"))
    return {"score": score, "max_score": 100, "grade": grade, "color": color, "breakdown": breakdown}


# ============================================================
# STEP 5: GENERATE RISK FLAGS
# ============================================================

def generate_risk_flags(project: Dict, phase_trail: List[Dict]) -> List[Dict]:
    """
    Points that need attention, from the current state of the project. A step
    that has not been reached yet is not flagged.
    """
    data          = _obj(project.get("data"))
    audit         = _obj(data.get("audit"))
    screening     = _obj(data.get("screening"))
    synthesizer   = _obj(data.get("synthesizer"))
    playbook      = _obj(data.get("playbook"))
    registration  = _obj(data.get("registration"))
    research_type = playbook.get("research_id", "")
    registered    = bool(_txt(registration.get("registrationNumber") or registration.get("altRegistrationNumber")))
    flags = []

    # Check innovation score
    score = audit.get("innovation_score")
    if score is not None and score < 30:
        flags.append({
            "severity":       "HIGH",
            "category":       "Innovation",
            "flag":           "LOW_INNOVATION_SCORE",
            "detail":         f"Innovation score is {score}% — significant overlap with existing research detected.",
            "recommendation": "Review the innovation fields suggested by the audit. Consider narrowing the research question or focusing on an underexplored angle."
        })

    # Check papers found
    papers = audit.get("papers_found")
    if papers == 0:
        flags.append({
            "severity":       "HIGH",
            "category":       "Literature",
            "flag":           "NO_PAPERS_FOUND",
            "detail":         f"No papers found in {_db_names(audit.get('databases_searched')) or 'the databases searched'}.",
            "recommendation": "Broaden keywords or check spelling. Very novel topics may require manual database search."
        })
    elif papers is not None and papers < 5:
        flags.append({
            "severity":       "MEDIUM",
            "category":       "Literature",
            "flag":           "FEW_PAPERS_FOUND",
            "detail":         f"Only {papers} papers found — limited evidence base.",
            "recommendation": "Broaden search strategy. Add synonyms and MeSH terms to search strings."
        })

    # Check screening criteria — only review types perform literature screening;
    # primary studies (RCT, cohort) have participant eligibility, not screening.
    if research_type in REVIEW_TYPES and screening:
        inc, exc = (len(c) for c in _criteria(screening))
        if inc < 3 or exc < 3:
            flags.append({
                "severity":       "MEDIUM",
                "category":       "Screening",
                "flag":           "INSUFFICIENT_CRITERIA",
                "detail":         f"Only {inc} inclusion and {exc} exclusion criteria defined.",
                "recommendation": "Check that the criteria cover population, intervention or concept, comparator, outcome and study design."
            })

    # Check pre-registration for reviews
    if research_type in ["SYSTEMATIC_REVIEW", "META_ANALYSIS", "UMBRELLA_REVIEW"] and not registered:
        flags.append({
            "severity":       "HIGH",
            "category":       "Registration",
            "flag":           "PROSPERO_REGISTRATION_REQUIRED",
            "detail":         f"Prospective registration of a {playbook.get('research_label')} is strongly recommended. PRISMA 2020 Item 24a (PRIOR 2022 Item 23a for an umbrella review) asks for the register name and number, or a statement that the review was not registered.",
            "recommendation": "Register your protocol at https://www.crd.york.ac.uk/PROSPERO/ before running any searches, or report that the review was not registered."
        })

    if research_type in ("RCT", "RCT_COMPLETED") and not registered:
        flags.append({
            "severity":       "HIGH",
            "category":       "Registration",
            "flag":           "TRIAL_REGISTRATION_REQUIRED",
            "detail":         "No trial registration number is recorded. A trial must be registered before the first participant is enrolled.",
            "recommendation": "Register at ClinicalTrials.gov or ISRCTN before enrolling any participants, or state in the report that the trial was not registered."
        })

    # Check statistical method
    if synthesizer and not _outcome_label(synthesizer) and _outcome_kind(synthesizer) != "not_applicable":
        flags.append({
            "severity":       "MEDIUM",
            "category":       "Statistics",
            "flag":           "OUTCOME_TYPE_MISSING",
            "detail":         "The type of the primary outcome is not recorded, so the analysis plan is general.",
            "recommendation": "Choose the outcome type on the analysis step, so that the method and the R code match it."
        })

    # Check references
    ref = _reference_state(data)
    if audit and not _obj(_obj(data.get("gatekeeper")).get("paper_verification")):
        flags.append({
            "severity":       "HIGH",
            "category":       "References",
            "flag":           "PAPERS_NOT_CHECKED",
            "detail":         "The papers found in the innovation audit were not checked.",
            "recommendation": "Check the papers by hand before you cite them."
        })
    if ref["listed"] and not ref["current"]:
        flags.append({
            "severity":       "HIGH",
            "category":       "References",
            "flag":           "REFERENCE_LIST_NOT_CHECKED",
            "detail":         ("The reference list of the manuscript changed after its last check." if ref["counts"]
                               else "The reference list of the manuscript was not checked."),
            "recommendation": "Run the reference check in the manuscript step."
        })
    elif any(ref["counts"].get(k) for k in ("not_found", "check", "not_checked")):
        c = ref["counts"]
        flags.append({
            "severity":       "HIGH" if c.get("not_found") else "MEDIUM",
            "category":       "References",
            "flag":           "REFERENCES_NEED_ATTENTION",
            "detail":         (f"Manuscript references: {c.get('not_found', 0)} not found, {c.get('check', 0)} with "
                               f"different details, {c.get('not_checked', 0)} not checked."),
            "recommendation": "Open these references and correct or remove them before submission."
        })

    # Steps that were completed although their last review asked for changes
    open_reviews = [str(p["step"]) for p in phase_trail
                    if p.get("step") and p["status"] == "COMPLETE" and _obj(p.get("review")).get("verdict") == "NEEDS WORK"]
    if open_reviews:
        flags.append({
            "severity":       "MEDIUM",
            "category":       "Review",
            "flag":           "REVIEW_COMMENTS_OPEN",
            "detail":         f"Steps completed while their last AI review said NEEDS WORK: {', '.join(open_reviews)}.",
            "recommendation": "Read these reviews again, and run them once more if you change the step."
        })

    return flags


# ============================================================
# STEP 6: BUILD OSF METADATA
# ============================================================

def build_osf_metadata(project: Dict) -> Dict:
    """
    Project details in the form OSF (Open Science Framework) asks for. Fields
    the project does not have yet are left out.
    """
    data     = _obj(project.get("data"))
    summary  = _obj(_obj(data.get("dialogue")).get("summary"))
    playbook, pico = _obj(data.get("playbook")), _obj(data.get("pico"))
    created  = project.get("createdAt")
    fields = {
        "title":        _txt(summary.get("title") or project.get("title")),
        "description":  _txt(summary.get("description"), 1000),
        "category":     "project",
        "tags":         _rows(summary.get("keywords"))[:10],
        "license":      "CC-By Attribution 4.0 International (suggested)",
        "created":      datetime.fromtimestamp(created / 1000).strftime("%Y-%m-%d") if isinstance(created, (int, float)) else "",
        "framework":    playbook.get("framework_label"),
        "research_type": playbook.get("research_label"),
        "checklist":    playbook.get("checklist"),
        "research_question": _txt(pico.get("question"), 600),
        "population":   _txt(pico.get("P"), 600),
        "intervention_or_concept": _txt(pico.get("I"), 600),
        "comparison_or_context":   _txt(pico.get("C"), 600),
        "outcome":      _txt(pico.get("O"), 600),
        "generated_by": "Astra-Pub v1.0 (European University Cyprus — MSc AI)",
    }
    return {k: v for k, v in fields.items() if v}


# ============================================================
# MAIN FUNCTION — Full Quality Engine
# ============================================================

def run_quality_engine(
    summary:       Dict,
    audit:         Dict,
    playbook:      Dict,
    screening:     Dict,
    synthesizer:   Dict,
    project:       Dict = None,
    ethics_checks: Dict = None
) -> Dict:
    """
    Main function — runs the full Quality Engine. Nothing here calls the AI
    model: every line comes from the saved project.

    Args:
        project       : the saved project (steps, data, dates, reviews)
        ethics_checks : the ethics items the researcher has ticked
        the others    : used only when no project is sent

    Returns:
        Complete quality report dict (JSON-serialisable)
    """
    if not project:
        project = {"data": {"dialogue": {"summary": summary}, "audit": audit, "playbook": playbook,
                            "screening": screening, "synthesizer": synthesizer}}
    playbook      = _obj(_obj(project.get("data")).get("playbook"))
    research_type = playbook.get("research_id") or project.get("researchTypeKey") or "SYSTEMATIC_REVIEW"

    phase_trail      = build_phase_audit_trail(project)
    rationale_log    = generate_rationale_log(project)
    ethics_checklist = build_ethics_checklist(research_type, ethics_checks)
    reproducibility  = calculate_reproducibility_score(project, phase_trail, ethics_checklist, research_type)
    risk_flags       = generate_risk_flags(project, phase_trail)

    print(f"Quality Engine: {research_type}, {len(phase_trail)} phases, {len(rationale_log)} decisions, "
          f"score {reproducibility['score']}/100, {len(risk_flags)} flags")

    return {
        "version":           2,
        "generated_at":      datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "research_title":    project.get("title") or _obj(summary).get("title"),
        "research_type":     research_type,
        "checklist":         playbook.get("checklist"),
        "framework":         "Astra-Pub v1.0",
        "phase_audit_trail": phase_trail,
        "rationale_log":     rationale_log,
        "ethics_checklist":  ethics_checklist,
        "reproducibility":   reproducibility,
        "risk_flags":        risk_flags,
        "quality_tool":      QUALITY_TOOLS.get("RCT" if research_type == "RCT_COMPLETED" else research_type),
        "osf_metadata":      build_osf_metadata(project)
    }
