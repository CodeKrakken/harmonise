declare module "react-native-web" {
  import type {
    ComponentType,
    ReactNode,
  } from "react";

  export const View: ComponentType<{
    children?: ReactNode;
    className?: string;
  }>;
}
