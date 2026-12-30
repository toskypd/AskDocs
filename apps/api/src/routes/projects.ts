import { AppError, createKeySchema, createProjectSchema, updateProjectSchema } from '@askdocs/contracts';
import { generateApiKey } from '@askdocs/core';
import { apiKeyRepo, type Project, projectRepo } from '@askdocs/db';
import { Router } from 'express';
import type { AppDeps } from '../app.ts';
import { ownerOf } from '../middleware/owner.ts';

export function projectView(p: Project) {
  return {
    id: p.id,
    name: p.name,
    assistantName: p.assistantName,
    welcomeMessage: p.welcomeMessage,
    customInstructions: p.customInstructions,
    suggestedQuestions: p.suggestedQuestions,
    allowedOrigins: p.allowedOrigins,
    monthlyQuestionLimit: p.monthlyQuestionLimit,
    createdAt: p.createdAt,
  };
}

/** Loads a project the signed-in owner owns, or 404s. Other people's projects look exactly like missing ones. */
export async function loadOwnedProject(deps: AppDeps, locals: Record<string, unknown>, id: string) {
  const project = await projectRepo(deps.db).getForOwner(ownerOf(locals).id, id);
  if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
  return project;
}

export function projectRoutes(deps: AppDeps): Router {
  const r = Router();
  const projects = projectRepo(deps.db);
  const keys = apiKeyRepo(deps.db);

  r.get('/', async (_req, res) => {
    const list = await projects.listForOwner(ownerOf(res.locals).id);
    res.json({ projects: list.map(projectView) });
  });

  r.post('/', async (req, res) => {
    const { name } = createProjectSchema.parse(req.body);
    const ownerId = ownerOf(res.locals).id;
    if ((await projects.countForOwner(ownerId)) >= deps.env.MAX_PROJECTS_PER_OWNER)
      throw new AppError(
        'LIMIT_REACHED',
        `You can have at most ${deps.env.MAX_PROJECTS_PER_OWNER} projects.`,
      );
    const project = await projects.create(ownerId, name);
    res.status(201).json({ project: projectView(project) });
  });

  r.get('/:id', async (req, res) => {
    res.json({ project: projectView(await loadOwnedProject(deps, res.locals, req.params.id)) });
  });

  r.patch('/:id', async (req, res) => {
    const data = updateProjectSchema.parse(req.body);
    const project = await projects.updateForOwner(ownerOf(res.locals).id, req.params.id, data);
    if (!project) throw new AppError('NOT_FOUND', 'Project not found.');
    res.json({ project: projectView(project) });
  });

  r.delete('/:id', async (req, res) => {
    const deleted = await projects.softDeleteForOwner(ownerOf(res.locals).id, req.params.id);
    if (!deleted) throw new AppError('NOT_FOUND', 'Project not found.');
    await deps.purgeProject(req.params.id);
    res.status(204).end();
  });

  r.get('/:id/keys', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, req.params.id);
    res.json({ keys: await keys.listForProject(project.id) });
  });

  r.post('/:id/keys', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, req.params.id);
    const { kind } = createKeySchema.parse(req.body);
    const generated = generateApiKey(kind);
    const key = await keys.create(project.id, kind, generated.prefix, generated.hash);
    // The only time the full key is ever returned.
    res.status(201).json({
      key: {
        id: key.id,
        kind: key.kind,
        prefix: key.prefix,
        createdAt: key.createdAt,
        secret: generated.plaintext,
      },
    });
  });

  r.delete('/:id/keys/:keyId', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, req.params.id);
    if (!(await keys.revoke(project.id, req.params.keyId))) throw new AppError('NOT_FOUND', 'Key not found.');
    res.status(204).end();
  });

  return r;
}
