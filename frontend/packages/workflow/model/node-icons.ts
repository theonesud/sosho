import type { IconName } from "../../../shell/ui/primitives";
import type { NodeType } from "./schema/workflow";

export const TYPE_ICONS: Readonly<Record<NodeType, IconName>> = {
  start: "bolt",
  end: "flag",
  agent: "bot",
  function: "code",
  human: "user",
  workflow: "nested",
};
