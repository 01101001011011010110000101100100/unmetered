import { createContext, useContext } from "react";
import type { Controller } from "../page/controller";
import { useStore, type State } from "../page/store";

export const ControllerContext = createContext<Controller | null>(null);

export function useController(): Controller {
  const controller = useContext(ControllerContext);
  if (!controller) throw new Error("ControllerContext is missing");
  return controller;
}

export function useInspector<T>(select: (state: State) => T): T {
  return useStore(useController().store, select);
}
