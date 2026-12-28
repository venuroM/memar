export interface TreeNode {
  name: string;
  /** POSIX-style path relative to the project root. */
  path: string;
  type: "dir" | "file";
  summary?: string;
  children?: TreeNode[];
}

export interface TreeFileInput {
  path: string;
  summary?: string;
}

interface MutableNode {
  name: string;
  path: string;
  type: "dir" | "file";
  summary?: string;
  children?: Map<string, MutableNode>;
}

/** Build a sorted, nested tree from flat POSIX-style paths. */
export function buildTree(files: TreeFileInput[], directories: string[] = []): TreeNode[] {
  const root = new Map<string, MutableNode>();

  const ensureDir = (segments: string[], summary?: string): MutableNode => {
    let level = root;
    let current: MutableNode | undefined;
    let acc = "";
    for (const segment of segments) {
      acc = acc ? `${acc}/${segment}` : segment;
      let node = level.get(segment);
      if (!node) {
        node = { name: segment, path: acc, type: "dir", children: new Map() };
        level.set(segment, node);
      } else if (node.type !== "dir") {
        node.type = "dir";
        node.children = node.children ?? new Map();
      }
      if (summary && acc === segments.join("/")) node.summary = summary;
      current = node;
      level = node.children!;
    }
    return current!;
  };

  for (const dir of directories) {
    const segments = dir.split("/").filter(Boolean);
    if (segments.length > 0) ensureDir(segments);
  }

  for (const file of files) {
    const segments = file.path.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    const fileName = segments[segments.length - 1]!;
    const parentSegments = segments.slice(0, -1);
    const parent = parentSegments.length > 0 ? ensureDir(parentSegments) : undefined;
    const level = parent ? parent.children! : root;
    let node = level.get(fileName);
    if (!node) {
      const parentPath = parentSegments.join("/");
      node = { name: fileName, path: parentPath ? `${parentPath}/${fileName}` : fileName, type: "file" };
      level.set(fileName, node);
    }
    if (file.summary) node.summary = file.summary;
  }

  const toTree = (level: Map<string, MutableNode>): TreeNode[] => {
    const nodes = [...level.values()].sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true });
    });
    return nodes.map((node) => {
      const result: TreeNode = { name: node.name, path: node.path, type: node.type };
      if (node.summary) result.summary = node.summary;
      if (node.type === "dir" && node.children) result.children = toTree(node.children);
      return result;
    });
  };

  return toTree(root);
}

/** Flatten a tree into ASCII connector lines (directories are suffixed with "/"). */
export function asciiTreeLines(nodes: TreeNode[], prefix = ""): string[] {
  const lines: string[] = [];
  nodes.forEach((node, index) => {
    const last = index === nodes.length - 1;
    const connector = last ? "└─ " : "├─ ";
    lines.push(`${prefix}${connector}${node.name}${node.type === "dir" ? "/" : ""}`);
    if (node.children && node.children.length > 0) {
      lines.push(...asciiTreeLines(node.children, prefix + (last ? "   " : "│  ")));
    }
  });
  return lines;
}

export function asciiTree(nodes: TreeNode[]): string {
  return asciiTreeLines(nodes).join("\n");
}

export function countTree(nodes: TreeNode[]): { files: number; dirs: number } {
  let files = 0;
  let dirs = 0;
  const walk = (list: TreeNode[]) => {
    for (const node of list) {
      if (node.type === "dir") {
        dirs++;
        if (node.children) walk(node.children);
      } else {
        files++;
      }
    }
  };
  walk(nodes);
  return { files, dirs };
}
