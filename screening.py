import json
import re
from typing import Dict, List
from llm_client import call_llm

# ============================================================
# ASTRA-PUB: SYSTEMATIC SCREENING — Objective 4
# Generates the vFINAL Excel structure and screening workflow.
# The Excel data is returned as JSON so the frontend can
# render and download it directly in the browser.
#
# Outputs:
#   - Screening criteria (inclusion / exclusion)
#   - PICO / PCC framework extraction
#   - vFINAL Excel column schema + seed rows
#   - Step-by-step screening SOP
#   - Search strings for PubMed, Scopus, Web of Science
# ============================================================


# ============================================================
# STEP 1: EXTRACT PICO / PCC FROM SUMMARY
# ============================================================

def extract_framework_elements(summary: Dict, research_type: str) -> Dict:
    """
    Extracts PICO (for RCT/Systematic Review) or
    PCC (for Scoping Review) elements from the research summary.
    """
    use_pcc = research_type in ["SCOPING_REVIEW"]
    framework_name = "PCC" if use_pcc else "PICO"

    if use_pcc:
        framework_prompt = """
Extract the following from the research idea:
- Population (P): Who is being studied?
- Concept (C): What is the main concept/phenomenon?
- Context (C): In what setting or context?

Return ONLY valid JSON:
{
  "framework": "PCC",
  "population": "...",
  "concept": "...",
  "context": "...",
  "research_question": "One clear research question"
}
"""
    else:
        framework_prompt = """
Extract the following from the research idea:
- Population (P): Who is being studied?
- Intervention (I): What intervention or exposure?
- Comparison (C): What is the comparison or control?
- Outcome (O): What outcomes are measured?

Return ONLY valid JSON:
{
  "framework": "PICO",
  "population": "...",
  "intervention": "...",
  "comparison": "...",
  "outcome": "...",
  "research_question": "One clear PICO research question"
}
"""

    prompt = f"""
You are Astra-Pub. Extract structured elements from this research idea.
Base every element ONLY on the research idea below — do not use outside knowledge or invent facts, study names, citations, or numbers. If an element is not stated, output "Not specified".

Research Title: {summary.get('title')}
Description: {summary.get('description')}
Keywords: {', '.join(summary.get('keywords', []))}
Goal: {summary.get('goal')}

{framework_prompt}
"""

    try:
        raw = call_llm(prompt, max_tokens=400)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            return json.loads(json_match.group())
    except Exception as e:
        print(f"  ⚠️  Framework extraction failed: {e}")

    return {
        "framework": framework_name,
        "research_question": summary.get("title", "N/A"),
        "population": "Not specified",
        "intervention": "Not specified",
        "comparison": "Not specified",
        "outcome": "Not specified"
    }


# ============================================================
# STEP 2: GENERATE INCLUSION / EXCLUSION CRITERIA
# ============================================================

def generate_screening_criteria(summary: Dict, framework_elements: Dict) -> Dict:
    """
    Generates inclusion and exclusion criteria based on
    the research summary and extracted framework elements.
    """
    prompt = f"""
You are Astra-Pub systematic review expert. Generate clear screening criteria.
These criteria are methodological eligibility rules derived ONLY from the PICO/research below — do not invent facts, specific study names, citations, or numeric thresholds the research does not state.

Research Title: {summary.get('title')}
Population: {framework_elements.get('population', 'N/A')}
Intervention: {framework_elements.get('intervention', framework_elements.get('concept', 'N/A'))}
Comparison: {framework_elements.get('comparison', framework_elements.get('context', 'N/A'))}
Outcome: {framework_elements.get('outcome', 'N/A')}
Keywords: {', '.join(summary.get('keywords', []))}

Generate exactly 5 inclusion criteria and 5 exclusion criteria.
Be specific and operationalizable — each criterion must be checkable by a reviewer.

Return ONLY valid JSON with no additional text:
{{
  "inclusion_criteria": [
    "criterion 1",
    "criterion 2",
    "criterion 3",
    "criterion 4",
    "criterion 5"
  ],
  "exclusion_criteria": [
    "criterion 1",
    "criterion 2",
    "criterion 3",
    "criterion 4",
    "criterion 5"
  ]
}}
"""

    try:
        raw = call_llm(prompt, max_tokens=800)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            result = json.loads(json_match.group())
            if "inclusion_criteria" in result and "exclusion_criteria" in result:
                if len(result["inclusion_criteria"]) > 0 and len(result["exclusion_criteria"]) > 0:
                    return result
    except Exception as e:
        print(f"  ⚠️  Criteria generation failed: {e}")

    # Intelligent fallback based on PICO elements
    population   = framework_elements.get('population', 'target population')
    intervention = framework_elements.get('intervention', framework_elements.get('concept', 'intervention'))
    outcome      = framework_elements.get('outcome', 'primary outcome')

    return {
        "inclusion_criteria": [
            f"Studies involving {population}",
            f"Studies assessing {intervention}",
            f"Studies reporting {outcome}",
            "Peer-reviewed publications in English",
            "Studies published from 2000 onwards",
            "Studies with a control or comparison group"
        ],
        "exclusion_criteria": [
            "Animal or in vitro studies",
            "Studies without a comparator group",
            "Conference abstracts or grey literature without peer review",
            "Studies with sample size below 10 participants",
            "Duplicate or overlapping publications",
            "Studies not reporting the primary outcome of interest"
        ]
    }


# ============================================================
# STEP 3: GENERATE SEARCH STRINGS
# ============================================================

def generate_search_strings(summary: Dict, framework_elements: Dict) -> Dict:
    """
    Generates optimised search strings for PubMed, Scopus,
    and Web of Science using MeSH terms and Boolean operators.
    """
    keywords = summary.get("keywords", [])
    population = framework_elements.get("population", "")
    intervention = framework_elements.get("intervention", framework_elements.get("concept", ""))
    outcome = framework_elements.get("outcome", "")

    prompt = f"""
You are Astra-Pub search string expert. Generate optimised database search strings.
Base the search terms ONLY on the title, keywords and PICO below — do not add unrelated concepts. Use only real, standard controlled-vocabulary terms (e.g. genuine MeSH headings); never fabricate a MeSH term or field tag that does not exist.

Research Title: {summary.get('title')}
Keywords: {', '.join(keywords)}
Population: {population}
Intervention/Concept: {intervention}
Outcome: {outcome}

Generate search strings for:
1. PubMed (use MeSH terms with [MeSH] tags and Boolean AND/OR)
2. Scopus (use TITLE-ABS-KEY syntax)
3. Web of Science (use TS= syntax)

Keep each string practical and not overly restrictive.

Return ONLY valid JSON:
{{
  "pubmed": "search string here",
  "scopus": "search string here",
  "web_of_science": "search string here",
  "notes": "Any important notes about the search strategy"
}}
"""

    try:
        raw = call_llm(prompt, max_tokens=600)
        json_match = re.search(r'\{.*\}', raw, re.DOTALL)
        if json_match:
            return json.loads(json_match.group())
    except Exception as e:
        print(f"  ⚠️  Search string generation failed: {e}")

    keyword_str = " AND ".join([f'"{k}"' for k in keywords[:3]])
    return {
        "pubmed":         f"{keyword_str}",
        "scopus":         f"TITLE-ABS-KEY({keyword_str})",
        "web_of_science": f"TS=({keyword_str})",
        "notes":          "Auto-generated — please refine before use"
    }


# ============================================================
# STEP 4: BUILD vFINAL EXCEL SCHEMA
# ============================================================

def build_vfinal_schema(
    summary:              Dict,
    framework_elements:   Dict,
    screening_criteria:   Dict,
    research_type:        str
) -> Dict:
    """
    Builds the vFINAL Excel schema — the single source of truth
    for all screening, extraction, and access data.
    """

    search_log_columns = [
        "Database", "Date Searched", "Search String",
        "Results Found", "Imported to Zotero", "Duplicates Removed", "Notes"
    ]

    search_log_rows = [
        ["PubMed",          "", "", "", "No", "", ""],
        ["Scopus",          "", "", "", "No", "", ""],
        ["Web of Science",  "", "", "", "No", "", ""],
        ["Cochrane Library","", "", "", "No", "", ""],
        ["Grey Literature", "", "", "", "No", "", ""],
    ]

    screening_columns = [
        "Record ID", "Title", "Authors", "Year", "Source/Journal",
        "Database", "DOI", "Reviewer 1 Decision", "Reviewer 2 Decision",
        "Conflict", "Final Decision", "Reason for Exclusion", "Notes"
    ]

    fulltext_columns = [
        "Record ID", "Title", "Authors", "Year", "DOI",
        "Full Text Available", "Access Method", "Reviewer 1 Decision",
        "Reviewer 2 Decision", "Conflict", "Final Decision",
        "Reason for Exclusion", "Notes"
    ]

    extraction_columns = [
        "Record ID", "Title", "Authors", "Year", "Journal", "DOI",
        "Country", "Study Design", "Sample Size", "Population Description",
    ]

    if research_type == "RCT":
        extraction_columns += [
            "Intervention Description", "Control/Comparison", "Randomisation Method",
            "Blinding", "Follow-up Duration", "Primary Outcome",
            "Primary Outcome Result", "Secondary Outcomes", "Adverse Events",
            "Risk of Bias (RoB 2)",
        ]
    elif research_type == "COHORT_STUDY":
        extraction_columns += [
            "Exposure Variable", "Comparison Group", "Follow-up Duration",
            "Outcome Measure", "Effect Estimate (OR/RR/HR)", "95% CI",
            "Confounders Adjusted", "Risk of Bias (ROBINS-I)",
        ]
    elif research_type == "META_ANALYSIS":
        extraction_columns += [
            "Effect Size", "Effect Type (OR/RR/SMD/MD)", "95% CI",
            "I² (%)", "p-value", "Number of Studies", "Heterogeneity Assessment",
        ]
    else:
        extraction_columns += [
            "Intervention/Exposure", "Comparison", "Key Outcome",
            "Main Findings", "Limitations", "Quality Assessment Score",
        ]

    extraction_columns += ["Extractor Name", "Extraction Date", "Notes"]

    prisma_columns = ["Stage", "Count", "Notes"]
    prisma_rows = [
        ["Records identified (total)",         "", "Sum of all database results"],
        ["Records after duplicate removal",    "", ""],
        ["Records screened (title/abstract)",  "", ""],
        ["Records excluded (title/abstract)",  "", ""],
        ["Full-text assessed for eligibility", "", ""],
        ["Full-text excluded",                 "", "With reasons"],
        ["Studies included in review",         "", "Final number"],
    ]

    return {
        "filename": "AstraPub_vFINAL.xlsx",
        "research_title": summary.get("title", "Research"),
        "sheets": {
            "Search_Log": {
                "columns": search_log_columns,
                "rows":    search_log_rows
            },
            "Title_Abstract_Screening": {
                "columns": screening_columns,
                "rows":    []
            },
            "Full_Text_Screening": {
                "columns": fulltext_columns,
                "rows":    []
            },
            "Data_Extraction": {
                "columns": extraction_columns,
                "rows":    []
            },
            "PRISMA_Flow_Counts": {
                "columns": prisma_columns,
                "rows":    prisma_rows
            }
        }
    }


# ============================================================
# STEP 5: GENERATE SCREENING SOP
# ============================================================

def generate_screening_sop(
    research_type:      str,
    checklist:          str,
    search_strings:     Dict,
    screening_criteria: Dict
) -> List[Dict]:
    """
    Generates a step-by-step Standard Operating Procedure
    for the screening process.
    """
    steps = [
        {
            "phase":       "Database Search",
            "step":        1,
            "title":       "Run searches in all databases",
            "description": "Use the generated search strings to search PubMed, Scopus, Web of Science, and Cochrane Library. Record the number of results per database in Sheet 1 (Search Log) of the vFINAL Excel.",
            "tools":       ["PubMed", "Scopus", "Web of Science", "Cochrane Library"],
            "checklist":   checklist
        },
        {
            "phase":       "Import & Deduplication",
            "step":        2,
            "title":       "Import to Zotero and remove duplicates",
            "description": "Export all results as RIS or BibTeX files. Import into Zotero. Use Zotero's duplicate detection or the Better BibTeX plugin to identify and remove duplicate records. Record final count in Search Log.",
            "tools":       ["Zotero", "Better BibTeX"],
            "checklist":   checklist
        },
        {
            "phase":       "Title/Abstract Screening",
            "step":        3,
            "title":       "Screen titles and abstracts in Rayyan",
            "description": "Import deduplicated records into Rayyan. Two independent reviewers screen each record using the inclusion/exclusion criteria. Mark each as Include, Exclude, or Maybe. Resolve conflicts by discussion or third reviewer.",
            "tools":       ["Rayyan"],
            "checklist":   checklist
        },
        {
            "phase":       "Title/Abstract Screening",
            "step":        4,
            "title":       "Record screening decisions in vFINAL Excel",
            "description": "Export Rayyan decisions and enter into Sheet 2 (Title/Abstract Screening) of the vFINAL Excel. Record both reviewer decisions, conflicts, and final decisions with reasons for exclusion.",
            "tools":       ["vFINAL Excel"],
            "checklist":   checklist
        },
        {
            "phase":       "Full-Text Screening",
            "step":        5,
            "title":       "Retrieve full texts for included records",
            "description": "Attempt to retrieve full texts via DOI, PubMed Central, institutional access, or Unpaywall. Record access status in Sheet 3 (Full-Text Screening). Contact authors for unavailable papers if needed.",
            "tools":       ["Unpaywall", "PubMed Central", "Institutional Library"],
            "checklist":   checklist
        },
        {
            "phase":       "Full-Text Screening",
            "step":        6,
            "title":       "Full-text eligibility assessment",
            "description": "Two reviewers independently assess each full text against the inclusion/exclusion criteria. Record decisions and reasons for exclusion in Sheet 3 of the vFINAL Excel.",
            "tools":       ["vFINAL Excel"],
            "checklist":   checklist
        },
        {
            "phase":       "Data Extraction",
            "step":        7,
            "title":       "Extract data from included studies",
            "description": "Use Sheet 4 (Data Extraction) of the vFINAL Excel as the standardised extraction form. Extract all required fields for each included study. Double-check all extracted data for accuracy.",
            "tools":       ["vFINAL Excel"],
            "checklist":   checklist
        },
        {
            "phase":       "PRISMA Flow",
            "step":        8,
            "title":       "Update PRISMA flow counts",
            "description": "Update Sheet 5 (PRISMA Flow Counts) with final numbers at each stage. These counts will be used to generate the PRISMA 2020 flow diagram in the Publication Packager.",
            "tools":       ["vFINAL Excel"],
            "checklist":   checklist
        }
    ]

    return steps


# ============================================================
# MAIN FUNCTION — Full Screening Setup
# ============================================================

def run_screening(summary: Dict, playbook: Dict) -> Dict:
    """
    Main function — generates the complete screening setup.
    """
    print(f"\n{'='*60}")
    print(f"ASTRA-PUB: SYSTEMATIC SCREENING — Objective 4")
    print(f"{'='*60}")

    research_type = playbook.get("research_id", "SYSTEMATIC_REVIEW")
    checklist     = playbook.get("checklist", "PRISMA 2020")

    print(f"  Research Type : {playbook.get('research_label')}")
    print(f"  Checklist     : {checklist}")
    print(f"{'='*60}\n")

    # Step 1: Extract PICO/PCC
    print("📋 Extracting framework elements (PICO/PCC)...")
    framework_elements = extract_framework_elements(summary, research_type)
    print(f"  ✅ Framework: {framework_elements.get('framework')}")

    # Step 2: Generate criteria
    print("📋 Generating inclusion/exclusion criteria...")
    screening_criteria = generate_screening_criteria(summary, framework_elements)
    inc = len(screening_criteria.get("inclusion_criteria", []))
    exc = len(screening_criteria.get("exclusion_criteria", []))
    print(f"  ✅ Inclusion: {inc} criteria | Exclusion: {exc} criteria")

    # Step 3: Generate search strings
    print("🔍 Generating database search strings...")
    search_strings = generate_search_strings(summary, framework_elements)
    print(f"  ✅ Strings generated for PubMed, Scopus, Web of Science")

    # Step 4: Build vFINAL Excel schema
    print("📊 Building vFINAL Excel schema...")
    excel_schema = build_vfinal_schema(
        summary, framework_elements, screening_criteria, research_type
    )
    sheets = len(excel_schema.get("sheets", {}))
    print(f"  ✅ {sheets} sheets defined")

    # Step 5: Generate SOP
    print("📌 Generating screening SOP...")
    sop = generate_screening_sop(
        research_type, checklist, search_strings, screening_criteria
    )
    print(f"  ✅ {len(sop)} SOP steps generated")

    result = {
        "research_title":      summary.get("title"),
        "research_type":       research_type,
        "checklist":           checklist,
        "framework_elements":  framework_elements,
        "screening_criteria":  screening_criteria,
        "search_strings":      search_strings,
        "excel_schema":        excel_schema,
        "sop":                 sop
    }

    print(f"\n{'='*60}")
    print(f"SCREENING SETUP COMPLETE")
    print(f"  PICO/PCC     : {framework_elements.get('framework')}")
    print(f"  Criteria     : {inc} inclusion / {exc} exclusion")
    print(f"  Search DBs   : PubMed, Scopus, Web of Science")
    print(f"  Excel Sheets : {sheets}")
    print(f"  SOP Steps    : {len(sop)}")
    print(f"{'='*60}\n")

    return result


# ============================================================
# STANDALONE TEST
# ============================================================

if __name__ == "__main__":
    test_summary = {
        "title": "Mediterranean Diet Adherence and Cardiovascular Disease Risk Reduction in Adults Aged 40-70",
        "description": "A systematic review investigating Mediterranean diet on cardiovascular risk markers.",
        "keywords": ["Mediterranean diet", "cardiovascular disease", "LDL cholesterol", "blood pressure", "BMI"],
        "goal": "To determine whether Mediterranean diet reduces cardiovascular disease risk markers.",
        "value": "Clinical evidence for dietary intervention in cardiovascular prevention.",
        "framework": "Publication"
    }

    test_playbook = {
        "research_id":    "SYSTEMATIC_REVIEW",
        "research_label": "Systematic Review",
        "checklist":      "PRISMA 2020"
    }

    result = run_screening(test_summary, test_playbook)
    print(json.dumps(result, indent=2, ensure_ascii=False))