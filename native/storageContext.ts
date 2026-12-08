import { createContext, useContext } from "react";
import type { LocalStoreAccess } from "./storage";

const LocalStoresContext = createContext<LocalStoreAccess | null>(null);

function useLocalStores(): LocalStoreAccess {
  const stores = useContext(LocalStoresContext);
  if (!stores) throw new Error("Sign in to access local application data.");
  return stores;
}

export { LocalStoresContext, useLocalStores };
