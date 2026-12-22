import { useSyncExternalStore } from "react";
import { PIPELINE_STAGES, type PipelineStage } from "@/types/ats";

const storageKey = "build:ats:hidden-stages";
const changeEvent = "build:ats:stage-visibility";
let inMemorySelection: string | undefined;

function subscribe(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) onChange();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, onChange);
  };
}

function readSelection() {
  try {
    return inMemorySelection ?? window.localStorage.getItem(storageKey) ?? "";
  } catch {
    return inMemorySelection ?? "";
  }
}

function writeSelection(hiddenStages: ReadonlySet<string>) {
  const value = PIPELINE_STAGES.filter((stage) => hiddenStages.has(stage)).join(",");
  try {
    window.localStorage.setItem(storageKey, value);
    inMemorySelection = undefined;
  } catch {
    inMemorySelection = value;
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function usePipelineStages() {
  const selection = useSyncExternalStore(subscribe, readSelection, () => "");
  const hiddenStages = new Set(selection.split(","));
  const visibleStages = PIPELINE_STAGES.filter((stage) => !hiddenStages.has(stage));

  function toggleStage(stage: PipelineStage) {
    const next = new Set(readSelection().split(","));
    if (next.has(stage)) next.delete(stage);
    else next.add(stage);
    writeSelection(next);
  }

  return { visibleStages, toggleStage, showAllStages: () => writeSelection(new Set()) };
}
