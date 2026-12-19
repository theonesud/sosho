import type { View } from "./camera";

interface Remembered {
  readonly scope: string;
  readonly view: View;
}

export interface CameraMemory {
  readonly remember: (section: string, scope: string, view: View) => void;
  readonly recall: (section: string, scope: string) => View | null;
}

export function createCameraMemory(): CameraMemory {
  const store = new Map<string, Remembered>();
  return {
    remember: (section, scope, view) => {
      store.set(section, { scope, view });
    },
    recall: (section, scope) => {
      const found = store.get(section);
      return found && found.scope === scope ? found.view : null;
    },
  };
}

export const cameraMemory = createCameraMemory();
