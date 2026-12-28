# Legacy plan creator data

This directory belongs to the **legacy** plan creator. Its bundled `city_data.json` is loaded by [`../utils.py`](../utils.py) for legacy API requests: `get_city_by_name` searches the JSON array by the `name` field, case-insensitively. Each entry must therefore have a string `name`; the matching city object is passed to the legacy plan graph by [`../tasks.py`](../tasks.py). The file path is resolved relative to the legacy module, independent of the working directory.

The original provenance note identifies `https://github.com/Open-Earth-Foundation/Climate-Action-Prioritization` and its `/scripts/upload_to_frontend` scripts as the source of `city_data.json`. This is a historical reference; that external generation workflow has not been verified by this audit. It is not a generation command provided by this directory.

This file requirement applies to the legacy API path. The legacy [`../local_call.py`](../local_call.py) instead loads per-action and per-city fixtures from `input_local_testing/`. The separate current plan creator builds city data in [`../../plan_creator/api.py`](../../plan_creator/api.py); this README does not define its data contract.
