"use client";

import { createContext, useContext } from "react";

/**
 * The name of the project the wizard is working on, for its heading. The wizard's page provides it for every step of an
 * existing project; on the new-project form there is no project yet and the heading says "New project".
 * (The heading said "New project" on every step of every project: Phase 10, slice B.)
 */
const WizardProjectName = createContext<string | null>(null);

export function WizardProjectProvider({
  name,
  children,
}: {
  name: string;
  children: React.ReactNode;
}) {
  return <WizardProjectName.Provider value={name}>{children}</WizardProjectName.Provider>;
}

export function useWizardProjectName(): string | null {
  return useContext(WizardProjectName);
}
