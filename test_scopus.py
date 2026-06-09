import os
import requests
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.environ.get("ELSEVIER_API_KEY")

print(f"API Key found: {API_KEY[:15]}..." if API_KEY else "No API Key found")

if not API_KEY:
    exit()

url = "https://api.elsevier.com/content/search/scopus"
headers = {
    "X-ELS-APIKey": API_KEY,
    "Accept": "application/json"
}
params = {
    "query": "TITLE-ABS-KEY(artificial intelligence)",
    "count": 3
}

print("\nTesting Scopus API...")
response = requests.get(url, headers=headers, params=params, timeout=15)
print(f"Status code: {response.status_code}")

if response.status_code == 200:
    data = response.json()
    entries = data.get("search-results", {}).get("entry", [])
    print(f"Success! Found {len(entries)} papers")
    for entry in entries:
        print(f"   {entry.get('dc:title', 'N/A')[:70]}...")
else:
    print(f"Failed: {response.text[:200]}")