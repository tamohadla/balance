import { supabase } from '../supabase-client.js';
import { createBatchService } from './batch-service-core.js';

export const {
  loadActiveItems,
  createBatchWithLines,
  runSmartValidation,
  recomputeBatchStats,
  loadBatch,
  updateLine,
  detectDuplicates,
  postReadyLines,
  listBatches,
  deleteBatch,
} = createBatchService(supabase);
