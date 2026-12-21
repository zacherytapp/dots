import { apt } from "../lib/pkg.ts";
import { applications } from "./applications.ts";
export const debian = applications(apt, []);
