import { describe, it, expect } from 'vitest';
import { AGY_BACKUPS, AGY_TASK_MODELS, agyModelFor, classifyFailure, GEMINI_FALLBACKS, modelChain } from './modelFallback';
import { AGY_MODELS, GEMINI_MODEL_CHOICES } from '../types/data';

describe('classifyFailure', () => {
    it('tells failures another model can avoid from ones it would repeat', () => {
        expect(classifyFailure(429, 'You exceeded your current quota')).toBe('quota');
        expect(classifyFailure(400, 'RESOURCE_EXHAUSTED')).toBe('quota');
        expect(classifyFailure(503, 'This model is currently experiencing high demand.')).toBe('overloaded');
        expect(classifyFailure(500)).toBe('overloaded');
        expect(classifyFailure(404, 'This model models/gemini-2.5-flash is no longer available to new users')).toBe('retired');
        expect(classifyFailure(400, 'Invalid JSON payload')).toBe('fatal');
        expect(classifyFailure(403, 'API key not valid')).toBe('fatal');
    });
});

describe('agy models', () => {
    it('picks by task unless one model is chosen for everything', () => {
        expect(agyModelFor('review', 'auto')).toBe('gemini-4-neon-high');
        expect(agyModelFor('news', 'auto')).toBe('gemini-helium-medium');
        expect(agyModelFor('news', 'gemini-4-neon-high')).toBe('gemini-4-neon-high');
    });

    it('treats a model agy no longer offers as automatic', () => {
        expect(agyModelFor('parse', 'gemini-3.8-flash-low')).toBe(AGY_TASK_MODELS.parse);
        expect(agyModelFor('chat')).toBe(AGY_TASK_MODELS.chat);
    });

    it('backs every model up with one of the other family', () => {
        for (const m of AGY_MODELS) expect(AGY_BACKUPS[m].includes('neon')).toBe(!m.includes('neon'));
    });
});

describe('modelChain', () => {
    const now = 1_000_000;
    it('tries the preferred model, then its backups, skipping cooling ones', () => {
        expect(modelChain('gemini-3.5-flash', new Map(), now)).toEqual(['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
        expect(modelChain('gemini-3.5-flash', new Map([['gemini-3.5-flash', now + 1], ['gemini-3.6-flash', now + 1]]), now))
            .toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
        expect(modelChain('gemini-3.5-flash', new Map([['gemini-3.5-flash', now - 1]]), now)[0]).toBe('gemini-3.5-flash');
    });

    it('keeps grounded cooldowns apart and tries everything when all are cooling', () => {
        const cool = new Map([['gemini-3.5-flash+search', now + 1]]);
        expect(modelChain('gemini-3.5-flash', cool, now)[0]).toBe('gemini-3.5-flash');
        expect(modelChain('gemini-3.5-flash', cool, now, '+search')[0]).toBe('gemini-3.6-flash');
        const chain = modelChain('gemini-3.1-flash-lite', new Map(), now);
        const all = new Map(chain.map(m => [m, now + 1]));
        expect(modelChain('gemini-3.1-flash-lite', all, now)).toEqual(chain);
        expect(modelChain('unknown-model', new Map(), now)).toEqual(['unknown-model']);
    });

    it('backs every offered model with up to three other offered models', () => {
        for (const m of GEMINI_MODEL_CHOICES) {
            const backups = GEMINI_FALLBACKS[m];
            expect(backups.length).toBeGreaterThan(0);
            expect(backups.length).toBeLessThanOrEqual(3);
            expect(backups).not.toContain(m);
            for (const b of backups) expect(GEMINI_MODEL_CHOICES).toContain(b);
        }
    });
});
