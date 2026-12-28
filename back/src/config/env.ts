import dotenv from "dotenv";
import { parseEnvironment } from "./settings.js";

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH, override: false, quiet: true });
export const env = parseEnvironment(process.env);
