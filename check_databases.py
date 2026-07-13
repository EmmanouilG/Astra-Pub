from database_search import search_databases

# Sample keywords — health-related so PubMed/Cochrane have something to find
keywords = ["Mediterranean diet", "cardiovascular disease", "blood pressure"]

databases = ["pubmed", "semantic_scholar", "scopus", "cochrane"]

print("=" * 60)
print("TESTING ALL 4 DATABASES")
print("=" * 60)

for db in databases:
    print(f"\n--- {db} ---")
    try:
        results, failed = search_databases(keywords, [db], max_results_per_db=5)
        print(f"RESULT: {len(results)} papers returned" + (" (FAILED)" if failed else ""))
        if results:
            print(f"SAMPLE TITLE: {results[0].get('title', 'N/A')[:80]}")
    except Exception as e:
        print(f"ERROR TYPE: {type(e).__name__}")
        print(f"ERROR: {str(e)}")

print("\n" + "=" * 60)
print("DONE")
print("=" * 60)