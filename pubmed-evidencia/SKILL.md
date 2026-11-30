---
name: pubmed-evidencia
description: Use when content, a post, a course, a report or an answer needs scientific references, when the user asks for studies, papers, evidence, PMID or DOI, when citing sports science or health research (INTEGRIA, UVM, Everton, FSKT), or when a citation must be checked before publishing. Triggers - buscar estudios, evidencia científica, referencias, citas, paper, PubMed, revisión sistemática, verificar cita.
---

# PubMed Evidencia

Búsqueda gratuita en PubMed (API oficial NCBI E-utilities), con respaldo automático en Europe PMC. No necesita API key ni costo.

**Regla central: nunca citar de memoria.** Toda referencia que llegue al usuario sale de este script con PMID o DOI verificados.

## Reglas de Carlos (contenido INTEGRIA y UVM)

- Solo estudios **2022 en adelante** (es el filtro por defecto) en revistas indexadas.
- Cada cita lleva **PMID y/o DOI**. Si no está en PubMed, decirlo y pedir verificar en ResearchGate.
- Preferir revisiones sistemáticas, metaanálisis y ensayos controlados aleatorizados (ECA).
- Explicar el hallazgo en lenguaje simple, en español, sin modismos.

## Comandos

Script: `~/.claude/skills/pubmed-evidencia/scripts/pubmed.mjs` (Node 18+). Agregar `--md` para obtener una lista legible.

| Tarea | Comando |
|---|---|
| Buscar | `node <script> search "query in English" --max 10 --md` |
| Solo revisiones/metaanálisis | `... search "..." --reviews` |
| Solo ECA | `... search "..." --rct` |
| Cambiar rango de años | `--from 2020 --to 2026` (solo si el usuario lo pide) |
| Solo MEDLINE (indexadas) | `--medline` |
| Leer resumen | `node <script> abstract <PMID>` |
| Verificar citas | `node <script> verify <PMID|DOI> [...]` |

## Flujo

1. Escribir la consulta **en inglés**, con términos MeSH o específicos (`"countermovement jump" soccer youth`).
2. Leer el resumen (`abstract`) de cada estudio antes de citarlo. **PubMed ordena por relevancia de palabras, no por pertinencia real**: un título que parece relevante puede no serlo.
3. Respetar los avisos ⚠️: términos ignorados por PubMed (reformular la consulta), artículo sin DOI, publicado antes de 2022, preprint sin revisión por pares.
4. Si la búsqueda da 0 resultados, el script prueba solo en Europe PMC. Si también falla, ampliar términos (quitar el más restrictivo).
5. Antes de publicar un texto que ya trae referencias, pasarlas todas por `verify`.

## Errores comunes

| Error | Corrección |
|---|---|
| Citar un estudio "conocido" sin buscarlo | Buscarlo o pasarlo por `verify`; si no aparece, no se cita |
| Consulta en español | PubMed indexa en inglés: traducir la consulta y responder en español |
| Usar el título sin leer el resumen | Correr `abstract` y confirmar población, diseño y resultado |
| Ignorar "PubMed ignoró términos" | Los resultados no corresponden a la consulta: reformularla |
| Lanzar muchas búsquedas en paralelo | NCBI permite 3 por segundo sin key; el script ya espera, pero hay que correrlas en serie |

Opcional: definir `NCBI_API_KEY` (gratis en la cuenta de NCBI) para subir a 10 consultas por segundo.
