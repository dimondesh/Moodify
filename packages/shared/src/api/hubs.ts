import { http } from "./platform";
import type { Hub, HubDetailResponse, HubFilters, HubTreeResponse } from "../types";

export async function fetchHubs(): Promise<Hub[]> {
  const res = await http().get("/hubs");
  return res.data.hubs || [];
}

export async function fetchHubTree(): Promise<HubTreeResponse> {
  const res = await http().get("/hubs/tree");
  return res.data;
}

/** Ids of genre hubs in the order of the user's taste; needs a signed-in user. */
export async function fetchHubsForUser(): Promise<string[]> {
  const res = await http().get("/hubs/for-you");
  return res.data.ids || [];
}

export async function fetchHubById(
  id: string,
  { style, language }: HubFilters = {},
): Promise<HubDetailResponse> {
  const res = await http().get(`/hubs/${id}`, {
    params: { style: style || undefined, language: language || undefined },
  });
  return res.data;
}
