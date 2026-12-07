import { http } from "./platform";
import type { Hub, HubDetailResponse } from "../types";

export async function fetchHubs(): Promise<Hub[]> {
  const res = await http().get("/hubs");
  return res.data.hubs || [];
}

export async function fetchHubById(id: string): Promise<HubDetailResponse> {
  const res = await http().get(`/hubs/${id}`);
  return res.data;
}
