import json
from gatekeeper import evidence_gatekeeper

result = evidence_gatekeeper(
    'Exercise reduces cardiovascular mortality in diabetic patients.',
    'Smith & Jones, 2023, DOI: 10.9999/fake.doi.99999'
)
print(json.dumps(result, indent=2))