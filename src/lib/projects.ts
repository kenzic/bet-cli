import path from 'node:path';
import { Config, Project } from './types.js';

export function listProjects(config: Config): Project[] {
  const projects = Object.values(config.projects);
  return projects.sort((a, b) => {
    if (a.rootName !== b.rootName) return a.rootName.localeCompare(b.rootName);
    return a.slug.localeCompare(b.slug);
  });
}

export function projectLabel(project: Project): string {
  return `${project.rootName}/${project.slug}`;
}

/** Path relative to the project's root (or its folder name if it is the root). */
export function projectRelativePath(project: Project): string {
  return path.relative(project.root, project.path) || path.basename(project.path);
}

/** One-line label used by `list` and `search`: "slug [root] relative/path". */
export function projectListLabel(project: Project): string {
  return `${project.slug} [${project.rootName}] ${projectRelativePath(project)}`;
}

export function findBySlug(projects: Project[], slug: string): Project[] {
  const normalized = slug.trim().toLowerCase();
  return projects.filter((project) => project.slug.toLowerCase() === normalized);
}
