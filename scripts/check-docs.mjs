#!/usr/bin/env node
// Gate de artefatos: confere que PRD, contratos, relatórios e arquivo de estado
// continuam amarrados. Roda dentro de scripts/gates.sh (npm run check-docs).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => existsSync(path.join(root, rel));

const VALID_STATUS = new Set(['pending', 'in_progress', 'in_evaluation', 'needs_fix', 'done']);

// 1. PRD: regras citadas em critérios, fora de escopo, critérios por feature.
const prd = read('docs/PRD.md');
const criterionLines = prd.split('\n').filter((l) => /^- \*\*(CA|CX|CI)-/.test(l));
for (let i = 1; i <= 13; i += 1) {
  const rule = `R${String(i).padStart(2, '0')}`;
  if (!criterionLines.some((l) => l.includes(rule))) errors.push(`PRD: ${rule} não é citada em nenhum critério`);
}
if (!/^## .*Fora de escopo/m.test(prd)) errors.push('PRD: falta a seção "Fora de escopo"');
const criteriaOf = (prefix) => [...new Set(criterionLines.map((l) => /\*\*((?:CA|CX|CI)-[A-Z0-9-]+)\*\*/.exec(l)?.[1]).filter((id) => id?.startsWith(prefix)))];

// 2. Estado: cada feature com pasta, artefatos e relatório coerentes com o status.
const state = JSON.parse(read('project-state.json'));
if (!Array.isArray(state.features) || state.features.length < 5) errors.push('estado: menos de 5 features');
const contracts = [];
for (const f of state.features ?? []) {
  if (!VALID_STATUS.has(f.status)) errors.push(`${f.id}: status inválido "${f.status}"`);
  if (!f.dir || !exists(f.dir)) {
    if (f.status !== 'pending') errors.push(`${f.id}: pasta ${f.dir} não existe`);
    continue;
  }
  if (f.status !== 'pending') {
    for (const doc of ['spec.md', 'plan.md', 'contract.md']) {
      if (!exists(path.join(f.dir, doc))) errors.push(`${f.id}: falta ${doc}`);
    }
  }
  if (exists(path.join(f.dir, 'contract.md'))) {
    const contract = read(path.join(f.dir, 'contract.md'));
    contracts.push(contract);
    for (const id of criteriaOf(`CA-${f.id}-`)) {
      if (!contract.includes(id)) errors.push(`${f.id}: contrato não mapeia ${id}`);
    }
  }
  if (f.latestReport) {
    if (!exists(f.latestReport)) {
      errors.push(`${f.id}: relatório ${f.latestReport} não existe`);
    } else {
      const report = read(f.latestReport);
      for (const label of ['Data', 'Commit avaliado', 'Ferramenta', 'Modelo', 'Veredito']) {
        if (!report.includes(label)) errors.push(`${f.id}: relatório sem o campo "${label}"`);
      }
    }
  }
  if (f.status === 'done' && !f.latestReport) errors.push(`${f.id}: concluída sem relatório`);
}

// 3. Critérios cross-feature: quando todos os contratos existem, cada CX/CI está em algum.
if (contracts.length === (state.features ?? []).length) {
  for (const id of [...criteriaOf('CX-'), ...criteriaOf('CI-01')]) {
    if (!contracts.some((c) => c.includes(id))) errors.push(`${id}: não aparece no mapeamento de nenhum contrato`);
  }
}

if (errors.length > 0) {
  console.error('check-docs: FALHOU');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`check-docs: OK (${state.features.length} features, ${contracts.length} contratos)`);
