/**
 * How Building Studio reads CivilMind Pro's data: material rates (Q7) and the project list (Q2).
 *
 * Both run on the same server (Q33), so the quickest route is a call to CivilMind's own API with the caller's login passed on
 * (cookie or bearer token; the token lasts one day, Q31). If Prabhu prefers to read the database directly, he writes one object
 * that fits `CivilMindDataSource` and hands it to `setCivilMindDataSource`; nothing else in the studio changes.
 *
 * The base address and the paths are settings (the team said the URLs "can be any" and will change):
 *   CIVILMIND_API_BASE_URL         e.g. http://localhost:5000          (no value = rates and projects are off, sample rates are used)
 *   CIVILMIND_MATERIAL_ITEMS_PATH  default /api/material-items/v1/:organizationId   (given by the team, Q7)
 *   CIVILMIND_PROJECTS_PATH        default /api/projects/:organizationId             (TODO: no address was given, Q2)
 */
import type { CivilMindMaterialItem } from "./construction.civilmindIntegration.js";

export interface CivilMindAuth { authorization?: string; cookie?: string }
export interface CivilMindProject { projectId: string; projectCode: string; name: string }

export interface CivilMindDataSource {
  materialItems(organizationId: string, auth: CivilMindAuth): Promise<CivilMindMaterialItem[]>;
  projects(organizationId: string, auth: CivilMindAuth): Promise<CivilMindProject[]>;
}

export interface CivilMindClientConfig { baseUrl: string; materialItemsPath: string; projectsPath: string; timeoutMilliseconds: number }

export class CivilMindUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "CivilMindUnavailable"; }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const readCivilMindConfig = (environment: Record<string, string | undefined>): CivilMindClientConfig | null => {
  const baseUrl = (environment.CIVILMIND_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!baseUrl) return null;
  return {
    baseUrl,
    materialItemsPath: (environment.CIVILMIND_MATERIAL_ITEMS_PATH ?? "/api/material-items/v1/:organizationId").trim(),
    projectsPath: (environment.CIVILMIND_PROJECTS_PATH ?? "/api/projects/:organizationId").trim(),
    timeoutMilliseconds: 10000,
  };
};

/** The team did not send a sample of the full answer, only one item. So accept a plain list, or a list inside data / items [Verify]. */
export const extractList = (body: unknown): unknown[] => {
  if (Array.isArray(body)) return body;
  if (!isRecord(body)) return [];
  for (const key of ["data", "items", "materialItems", "projects", "results"]) {
    const inner = body[key];
    if (Array.isArray(inner)) return inner;
    if (isRecord(inner)) { const nested = extractList(inner); if (nested.length > 0) return nested; }
  }
  return [];
};

export const parseMaterialItems = (body: unknown): CivilMindMaterialItem[] => {
  const items: CivilMindMaterialItem[] = [];
  for (const raw of extractList(body)) {
    if (!isRecord(raw)) continue;
    const { productName, unit, currentRate } = raw;
    if (typeof productName !== "string" || typeof unit !== "string" || typeof currentRate !== "number") continue;
    items.push({
      productName, unit, currentRate,
      ...(typeof raw.refNo === "string" ? { refNo: raw.refNo } : {}),
      ...(typeof raw.status === "string" ? { status: raw.status } : {}),
      ...(typeof raw.isActive === "boolean" ? { isActive: raw.isActive } : {}),
    });
  }
  return items;
};

/** TODO(Q2): the project fields are not confirmed. The studio looks for an id, a code (such as VL-2026-001) and a name under the usual names. */
export const parseProjects = (body: unknown): CivilMindProject[] => {
  const projects: CivilMindProject[] = [];
  for (const raw of extractList(body)) {
    if (!isRecord(raw)) continue;
    const projectId = [raw._id, raw.id, raw.projectId].find((candidate): candidate is string => typeof candidate === "string");
    const projectCode = [raw.projectCode, raw.code, raw.projectNumber].find((candidate): candidate is string => typeof candidate === "string") ?? "";
    const name = [raw.name, raw.projectName, raw.title].find((candidate): candidate is string => typeof candidate === "string");
    if (projectId && name) projects.push({ projectId, projectCode, name });
  }
  return projects;
};

type FetchReply = { ok: boolean; status: number; json(): Promise<unknown> };
export type CivilMindFetch = (url: string, init: { method: string; headers: Record<string, string>; signal: AbortSignal }) => Promise<FetchReply>;

export const createHttpDataSource = (config: CivilMindClientConfig, fetchFunction: CivilMindFetch | null = (globalThis as unknown as { fetch?: CivilMindFetch }).fetch ?? null): CivilMindDataSource => {
  const get = async (pathTemplate: string, organizationId: string, auth: CivilMindAuth): Promise<unknown> => {
    if (!fetchFunction) throw new CivilMindUnavailable("This server cannot make web requests");
    const url = `${config.baseUrl}${pathTemplate.replace(":organizationId", encodeURIComponent(organizationId))}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (auth.authorization) headers.authorization = auth.authorization;
    if (auth.cookie) headers.cookie = auth.cookie;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMilliseconds);
    try {
      const reply = await fetchFunction(url, { method: "GET", headers, signal: controller.signal });
      if (!reply.ok) throw new CivilMindUnavailable(`CivilMind answered ${reply.status}`);
      return await reply.json();
    } catch (error) {
      if (error instanceof CivilMindUnavailable) throw error;
      throw new CivilMindUnavailable("CivilMind could not be reached");
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    materialItems: async (organizationId, auth) => parseMaterialItems(await get(config.materialItemsPath, organizationId, auth)),
    projects: async (organizationId, auth) => parseProjects(await get(config.projectsPath, organizationId, auth)),
  };
};
