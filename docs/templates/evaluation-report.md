# Relatório de avaliação — F0X <nome>

| Campo | Valor |
|---|---|
| Data | AAAA-MM-DD HH:MM (fuso) |
| Feature | F0X — <nome> |
| Commit avaliado | `<sha completo>` (branch `<branch>`) |
| Ferramenta | <ex.: Claude Code, subagente `general-purpose` com contexto vazio> |
| Modelo | <ex.: claude-opus-5-5> |
| Avaliador | agente independente (não implementou a feature) |
| Contrato | `docs/features/F0X-<nome>/contract.md` |
| Veredito geral | APROVADO / REPROVADO |

## Ambiente

<SO, versões de Docker/Node, como o ambiente foi subido, porta usada>

## Veredito por item

| Item | Veredito | Evidência (resumo) |
|---|---|---|
| C-F0X-01 | APROVADO | <ex.: `curl …` → 200> |

## Evidências

### C-F0X-01

```text
$ <comando>
<saída>
```

## Gates

```text
<resumo de ./scripts/gates.sh: pass/fail>
```

## Observações

<riscos, comportamentos fora do contrato, sugestões; não alteram o veredito>
