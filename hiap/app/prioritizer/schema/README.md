# Prioritizer data schemas

This directory contains JSON schemas for data files:

- `city_schema.json`: a city object (Draft 7), requiring `locode`, `name`, `region`, and `regionName`.
- `generic_action_schema.json`: a climate action object (Draft 2020-12), with mitigation and adaptation properties. Its `appliesTo` and `generated` annotations are metadata, not validation rules.
- `priority.json`: an array of priority records (Draft 7), including city/action identifiers, an integer `actionPriority` from 0 to 100, and a string `explanation`.

The helper scripts [`validator_city_data.py`](../scripts/validator_city_data.py) and [`validator_action_list_schema.py`](../scripts/validator_action_list_schema.py) load the city and action schemas respectively and validate individual entries from data files. Their relative paths resolve from the working directory and assume `hiap/app/prioritizer/scripts/`.

These data-file schemas are separate from the API's Pydantic contracts in [`models.py`](../models.py). For example, the city JSON schema expects an unspaced uppercase LOCODE such as `BRSAO`, while `CityContextData` expects a spaced value such as `BR SAO`.
