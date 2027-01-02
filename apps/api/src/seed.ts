// Local demo data: an owner you can sign in as, with one project. Refuses to run in production.
import { DEMO_LOGIN } from '@askdocs/contracts';
import { createDeps } from './deps.ts';

const deps = createDeps();
if (deps.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}
const { email, password } = DEMO_LOGIN;
const existing = await deps.db.user.findUnique({ where: { email } });
if (!existing) {
  await deps.auth.api.signUpEmail({ body: { email, password, name: 'Demo Owner' } });
}
const user = await deps.db.user.findUniqueOrThrow({ where: { email } });
if (!(await deps.db.project.findFirst({ where: { ownerId: user.id, deletedAt: null } }))) {
  await deps.db.project.create({
    data: {
      ownerId: user.id,
      name: 'Demo project',
      suggestedQuestions: ['What plans do you offer?', 'How do refunds work?'],
    },
  });
}
console.log(`Demo owner ready: ${email} / ${password} (local use only)`);
await deps.close();
