import { Project } from "ts-morph";

const args = process.argv.slice(2);
const tsconfig = args[0] ?? "frontend/tsconfig.json";
const srcPath = args[1];
const dstPath = args[2];

if (!srcPath || !dstPath) {
  console.error("usage: ts_move_component.ts <tsconfig> <src> <dst>");
  process.exit(2);
}

const project = new Project({ tsConfigFilePath: tsconfig });
const sourceFile = project.getSourceFileOrThrow(srcPath);
sourceFile.move(dstPath);
project.saveSync();
