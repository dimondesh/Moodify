import { takeOverOldDomain } from "./lib/movedDomain";

void takeOverOldDomain().then(() => import("./bootstrap"));
