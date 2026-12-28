import typescriptBunLibrarySource from "../presets/typescript-bun-library.yaml" with { type: "text" };
import typescriptBunCliSource from "../presets/typescript-bun-cli.yaml" with { type: "text" };
import typescriptBunApiSource from "../presets/typescript-bun-api.yaml" with { type: "text" };
import typescriptReactViteSource from "../presets/typescript-react-vite.yaml" with { type: "text" };
import webStaticSource from "../presets/web-static.yaml" with { type: "text" };
import pythonPackageSource from "../presets/python-package.yaml" with { type: "text" };
import pythonFastapiSource from "../presets/python-fastapi.yaml" with { type: "text" };
import goCliSource from "../presets/go-cli.yaml" with { type: "text" };
import goHttpServiceSource from "../presets/go-http-service.yaml" with { type: "text" };
import rustCliSource from "../presets/rust-cli.yaml" with { type: "text" };
import rustLibrarySource from "../presets/rust-library.yaml" with { type: "text" };
import javaMavenSource from "../presets/java-maven.yaml" with { type: "text" };
import csharpDotnetSource from "../presets/csharp-dotnet.yaml" with { type: "text" };
import cCmakeSource from "../presets/c-cmake.yaml" with { type: "text" };
import cppCmakeSource from "../presets/cpp-cmake.yaml" with { type: "text" };
import rubyGemSource from "../presets/ruby-gem.yaml" with { type: "text" };
import elixirMixSource from "../presets/elixir-mix.yaml" with { type: "text" };

import { parseBlueprintText, type LoadedBlueprint } from "./template.ts";

export interface BuiltinSource {
  fileName: string;
  text: string;
}

/** Curated order: TypeScript & web first, then Python, Go, Rust, JVM, .NET, C/C++, Ruby, Elixir. */
export const BUILTIN_SOURCES: BuiltinSource[] = [
  { fileName: "typescript-bun-library.yaml", text: typescriptBunLibrarySource },
  { fileName: "typescript-bun-cli.yaml", text: typescriptBunCliSource },
  { fileName: "typescript-bun-api.yaml", text: typescriptBunApiSource },
  { fileName: "typescript-react-vite.yaml", text: typescriptReactViteSource },
  { fileName: "web-static.yaml", text: webStaticSource },
  { fileName: "python-package.yaml", text: pythonPackageSource },
  { fileName: "python-fastapi.yaml", text: pythonFastapiSource },
  { fileName: "go-cli.yaml", text: goCliSource },
  { fileName: "go-http-service.yaml", text: goHttpServiceSource },
  { fileName: "rust-cli.yaml", text: rustCliSource },
  { fileName: "rust-library.yaml", text: rustLibrarySource },
  { fileName: "java-maven.yaml", text: javaMavenSource },
  { fileName: "csharp-dotnet.yaml", text: csharpDotnetSource },
  { fileName: "c-cmake.yaml", text: cCmakeSource },
  { fileName: "cpp-cmake.yaml", text: cppCmakeSource },
  { fileName: "ruby-gem.yaml", text: rubyGemSource },
  { fileName: "elixir-mix.yaml", text: elixirMixSource },
];

let cached: LoadedBlueprint[] | undefined;

/** Parse the embedded built-in presets once per process. */
export function loadBuiltinBlueprints(): LoadedBlueprint[] {
  if (cached) return cached;
  cached = BUILTIN_SOURCES.map(({ fileName, text }) =>
    parseBlueprintText(text, { source: "builtin", filePath: `builtin:${fileName}` }),
  );
  return cached;
}

export function isBuiltinBlueprintId(id: string): boolean {
  return loadBuiltinBlueprints().some((blueprint) => blueprint.id === id);
}
