# Expert comparison data for the training notebook

This folder stores expert-labelled action comparisons and reference snapshots for
[`../pairwise_ranking.ipynb`](../pairwise_ranking.ipynb).

## Comparison batches

- `input/` is the batch selected by the checked-in notebook.
- `25_02_input_old/` and `input_old/` retain older comparison batches; the notebook includes commented alternatives for selecting them.

The JSON files contain arrays of comparisons with `SessionID`, `CityLocode`,
`ActionA`, `ActionB`, and `PreferredAction`, and optional notes. Labels can include
`Unsure`; the notebook has options for filtering labels and comparisons.

## Reference snapshots

- `references/city_data.json` contains city context used to enrich comparisons, joined by city locode.
- `references/merged.json` is the original action list documented as the basis for expert comparisons. It remains a commented alternative in the notebook.
- `references/merged_main_hazards.json` is an experimental action list with at most one hazard per action. It is a commented alternative, not the selected input.
- `references/merged_individual_adaptation_effectiveness.json` is the action list selected by the notebook for training, including `AdaptationEffectivenessPerHazard` fields. Actions are joined to comparisons by `ActionID`.

The original data notes record that comparisons used `merged.json` and training
used `merged_individual_adaptation_effectiveness.json`. The checked-in notebook
confirms the latter selection, but these files alone do not establish the training
provenance of any deployed model.

## Notebook paths

The notebook currently uses absolute Google Drive paths under
`/content/drive/MyDrive/CAP/data/`, rather than resolving this local directory.
Before running it with this checkout, adjust `folder_path`, `path_city_data`, and
`path_action_data` or provide the corresponding Drive layout. Preserve the city
and action context behind the expert labels when changing reference data; the
notebook warns that changing underlying data can change the meaning of comparisons.
