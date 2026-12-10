import { two } from "./two";
import { z } from "zod";

export const one = (): number => two() + Number(z);
