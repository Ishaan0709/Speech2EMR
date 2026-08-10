import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";

export function getWsUrl(path: string, consultationId?: string) {
  const base = API_URL.replace(/^http/, "ws");
  const url = new URL(path, base);
  if (consultationId) url.searchParams.set("consultation_id", consultationId);
  return url.toString();
}

export function formatDate(d: string | Date) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(d));
}
