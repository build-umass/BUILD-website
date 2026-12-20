import type { RubricDefinition } from "../../types/interview";

export function rubricMaximum(definition: RubricDefinition): number {
  return definition.sections
    .flatMap(({ fields }) => fields)
    .reduce(
      (maximum, field) => maximum + (field.kind === "points" ? field.max : 0),
      0,
    );
}
