/**
 * useAutoSave.ts
 * 
 * Custom hook that periodically saves the canvas state to the backend
 * if there are unsaved changes and no active generations.
 */

import { useCallback, useEffect, useRef } from 'react';
import { NodeData } from '../types';

interface UseAutoSaveOptions {
    isDirty: boolean;
    nodes: NodeData[];
    onSave: () => Promise<void>;
    interval?: number; // In milliseconds, default 60s
}

export const useAutoSave = ({
    isDirty,
    nodes,
    onSave,
    interval = 60000
}: UseAutoSaveOptions) => {
    const lastSaveTimeRef = useRef<number>(Date.now());
    const isSavingRef = useRef<boolean>(false);
    const pendingSaveRef = useRef<boolean>(false);

    const checkAndSave = useCallback(async () => {
        // Only save if dirty and we have nodes
        if (!isDirty || nodes.length === 0) return;

        // Queue one follow-up save if generation finishes while an earlier
        // LOADING state is still being persisted.
        if (isSavingRef.current) {
            pendingSaveRef.current = true;
            return;
        }

        try {
            isSavingRef.current = true;
            console.log('[Auto-Save] Persisting canvas state...');
            await onSave();
            lastSaveTimeRef.current = Date.now();
        } catch (error) {
            console.error('[Auto-Save] Failed to auto-save:', error);
        } finally {
            isSavingRef.current = false;
            if (pendingSaveRef.current) {
                pendingSaveRef.current = false;
                void checkAndSave();
            }
        }
    }, [isDirty, nodes, onSave]);

    useEffect(() => {
        const debounceTimer = setTimeout(checkAndSave, 1500);
        const intervalTimer = setInterval(checkAndSave, interval);

        return () => {
            clearTimeout(debounceTimer);
            clearInterval(intervalTimer);
        };
    }, [checkAndSave, interval]);

    return {
        lastSaveTime: lastSaveTimeRef.current
    };
};
