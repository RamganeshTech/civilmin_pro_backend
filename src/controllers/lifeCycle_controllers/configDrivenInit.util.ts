// src/utils/configDrivenInit.util.ts

import { ApiError } from "../../utils/apiError.js";

interface InitializeConfigDrivenCollectionArgs<TConfig, TDoc> {
  Model: {
    countDocuments: (filter: Record<string, any>) => Promise<number>;
    insertMany: (docs: TDoc[]) => Promise<any>;
  };
  projectId: string;
  config: TConfig[];
  mapConfigToDoc: (item: TConfig) => TDoc;
  alreadyInitializedMessage?: string;
  onAlreadyInitialized?: "throw" | "skip"; // "throw" = explicit init endpoint, "skip" = ensure-before-use
}

export async function initializeConfigDrivenCollection<TConfig, TDoc>({
  Model,
  projectId,
  config,
  mapConfigToDoc,
  alreadyInitializedMessage = "Already initialized for this project",
  onAlreadyInitialized = "throw",
}: InitializeConfigDrivenCollectionArgs<TConfig, TDoc>): Promise<TDoc[] | null> {
  const existingCount = await Model.countDocuments({ projectId, isActive: true });
  if (existingCount > 0) {
    if (onAlreadyInitialized === "skip") return null;
    throw new ApiError(409, alreadyInitializedMessage);
  }

  try {
    const docs = config.map(mapConfigToDoc);
    const created = await Model.insertMany(docs);
    return created as unknown as TDoc[];
  } catch (err: any) {
    // Two concurrent "ensure" calls can both pass the count check before either inserts.
    // The unique { projectId, gateId } index then rejects the second insertMany — that's
    // fine in skip mode (someone else just finished initializing); re-throw otherwise.
    if (onAlreadyInitialized === "skip" && err?.code === 11000) return null;
    throw err;
  }
}