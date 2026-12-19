import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  type ClientRecord,
  type CurrencyCode,
  DEBT_LIMITS,
  DEBT_STATUS_META,
  type DebtControlRecord,
  type DebtHistoryEvent,
  type DebtHistoryEventType,
  type DebtStatus,
  type ImportBatch,
  type ImportType,
  INITIAL_REPS,
  type ReceivableRecord,
  type SaleRecord,
  type SalesPlan,
  type SalesRep,
  SCHEMA_LIMITS,
  type UserWorkspace,
} from '../types/crm';
import { db, handleFirestoreError, OperationType } from './firebase';
import { getRepBaselineTotalPlan } from './defaultPlans';
import { findRepAliasRule, isExcludedRep, resolveCanonicalRep } from './excel';
import {
  clampString,
  daysBetweenIso,
  getCurrentPeriod,
  getWeekOfMonth,
  makeSafeId,
  normalizeText,
} from './format';
import { getTodayIsoLocal } from './workdays';

const BATCH_LIMIT = 400;

async function commitInChunks(
  operations: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  for (let i = 0; i < operations.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    const slice = operations.slice(i, i + BATCH_LIMIT);
    slice.forEach((op) => op(batch));
    await batch.commit();
  }
}

export async function ensureWorkspaceAndReps(uid: string): Promise<{
  workspace: UserWorkspace;
  reps: SalesRep[];
}> {
  const userPath = `users/${uid}`;
  const repsPath = `users/${uid}/reps`;

  try {
    const userRef = doc(db, userPath);
    const userSnap = await getDoc(userRef);

    let workspace: UserWorkspace;
    if (!userSnap.exists()) {
      workspace = {
        ownerId: uid,
        currency: 'KZT',
        activePeriod: getCurrentPeriod(),
        repsInitialized: true,
      };
      const batch = writeBatch(db);
      batch.set(userRef, {
        ...workspace,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (const seed of INITIAL_REPS) {
        const repRef = doc(db, repsPath, seed.id);
        batch.set(repRef, {
          ownerId: uid,
          fullName: seed.fullName,
          defaultPlan: getRepBaselineTotalPlan(seed.id),
          sortOrder: seed.sortOrder,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } else {
      workspace = userSnap.data() as UserWorkspace;
      if (!workspace.repsInitialized) {
        const existingRepsSnap = await getDocs(
          query(collection(db, repsPath), where('ownerId', '==', uid), limit(50))
        );
        if (existingRepsSnap.empty) {
          const batch = writeBatch(db);
          for (const seed of INITIAL_REPS) {
            batch.set(doc(db, repsPath, seed.id), {
              ownerId: uid,
              fullName: seed.fullName,
              defaultPlan: getRepBaselineTotalPlan(seed.id),
              sortOrder: seed.sortOrder,
              active: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.update(userRef, {
            repsInitialized: true,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          workspace = { ...workspace, repsInitialized: true };
        }
      }
    }

    const repsSnap = await getDocs(
      query(collection(db, repsPath), where('ownerId', '==', uid), limit(100))
    );
    const seedNameById = new Map(INITIAL_REPS.map((s) => [s.id, s.fullName]));
    const oldShortNames: Record<string, string> = {
      rep_gridunova_n: 'Гридунова Наталья',
      rep_makagonova_e: 'Макагонова Екатерина',
      rep_shomanova_z: 'Шоманова Жадыра',
    };
    const nameSyncOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    const reps: SalesRep[] = repsSnap.docs
      .map((d) => {
        const data = d.data() as Omit<SalesRep, 'id'>;
        const targetFull = seedNameById.get(d.id);
        const baselineTotal = getRepBaselineTotalPlan(d.id);
        const needsNameSync = Boolean(targetFull && oldShortNames[d.id] === data.fullName);
        const needsPlanSync = baselineTotal > 0 && (!data.defaultPlan || data.defaultPlan === 0);
        if (needsNameSync || needsPlanSync) {
          const nextName = needsNameSync && targetFull ? targetFull : data.fullName;
          const nextPlan = needsPlanSync ? baselineTotal : data.defaultPlan;
          nameSyncOps.push((b) =>
            b.update(doc(db, repsPath, d.id), {
              fullName: nextName,
              defaultPlan: nextPlan,
              updatedAt: serverTimestamp(),
            })
          );
          return { id: d.id, ...data, fullName: nextName, defaultPlan: nextPlan };
        }
        return { id: d.id, ...data };
      })
      .filter((r) => !findRepAliasRule(r.fullName) && !isExcludedRep(r.fullName))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    if (nameSyncOps.length > 0) {
      await commitInChunks(nameSyncOps);
    }

    return { workspace, reps };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function loadAllWorkspaceData(uid: string): Promise<{
  plans: SalesPlan[];
  sales: SaleRecord[];
  receivables: ReceivableRecord[];
  clients: ClientRecord[];
  imports: ImportBatch[];
  debtControls: DebtControlRecord[];
  debtHistory: DebtHistoryEvent[];
}> {
  const base = `users/${uid}`;
  try {
    const [
      plansSnap,
      salesSnap,
      recSnap,
      clientsSnap,
      importsSnap,
      debtControlsSnap,
      debtHistorySnap,
    ] = await Promise.all([
      getDocs(query(collection(db, `${base}/plans`), where('ownerId', '==', uid), limit(1000))),
      getDocs(query(collection(db, `${base}/sales`), where('ownerId', '==', uid), limit(3000))),
      getDocs(
        query(collection(db, `${base}/receivables`), where('ownerId', '==', uid), limit(2000))
      ),
      getDocs(query(collection(db, `${base}/clients`), where('ownerId', '==', uid), limit(2000))),
      getDocs(query(collection(db, `${base}/imports`), where('ownerId', '==', uid), limit(200))),
      getDocs(
        query(collection(db, `${base}/debtControls`), where('ownerId', '==', uid), limit(1000))
      ),
      getDocs(
        query(collection(db, `${base}/debtHistory`), where('ownerId', '==', uid), limit(2000))
      ),
    ]);

    return {
      plans: plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SalesPlan, 'id'>) })),
      sales: salesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleRecord, 'id'>) })),
      receivables: recSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ReceivableRecord, 'id'>),
      })),
      clients: clientsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ClientRecord, 'id'>),
      })),
      imports: importsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ImportBatch, 'id'>) }))
        .sort((a, b) => {
          const ta = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tb = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tb - ta;
        }),
      debtControls: debtControlsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DebtControlRecord, 'id'>),
      })),
      debtHistory: debtHistorySnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DebtHistoryEvent, 'id'>) }))
        .sort((a, b) => {
          if (b.eventDate !== a.eventDate) return b.eventDate.localeCompare(a.eventDate);
          const ta = (a.createdAt as { seconds?: number })?.seconds ?? 0;
          const tb = (b.createdAt as { seconds?: number })?.seconds ?? 0;
          return tb - ta;
        }),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, base);
  }
}

export async function updateWorkspaceSettings(
  uid: string,
  patch: Partial<Pick<UserWorkspace, 'currency' | 'activePeriod'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, path), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function upsertSalesRep(
  uid: string,
  input: { id?: string; fullName: string; defaultPlan: number; sortOrder: number; active: boolean }
): Promise<string> {
  const fullName = clampString(input.fullName, SCHEMA_LIMITS.repNameMax);
  const defaultPlan = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(input.defaultPlan) || 0));
  const id = input.id && SCHEMA_LIMITS.idPattern.test(input.id) ? input.id : makeSafeId('rep');
  const path = `users/${uid}/reps/${id}`;
  try {
    const ref = doc(db, path);
    if (input.id) {
      await updateDoc(ref, {
        fullName,
        defaultPlan,
        sortOrder: input.sortOrder,
        active: input.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        fullName,
        defaultPlan,
        sortOrder: input.sortOrder,
        active: input.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteSalesRep(uid: string, repId: string): Promise<void> {
  const path = `users/${uid}/reps/${repId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertMonthlyPlan(
  uid: string,
  repId: string,
  repName: string,
  period: string,
  amount: number
): Promise<void> {
  const planId = `${repId}_${period.replace('-', '_')}`;
  const path = `users/${uid}/plans/${planId}`;
  const safeAmount = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(amount) || 0));
  const safeName = clampString(repName, SCHEMA_LIMITS.repNameMax);
  try {
    const ref = doc(db, path);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        repName: safeName,
        amount: safeAmount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        repId,
        repName: safeName,
        period,
        amount: safeAmount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface IncomingSaleInput {
  repId: string;
  repName: string;
  clientName: string;
  productGroup: string;
  amount: number;
  quantity: number;
  date: string;
  period: string;
}

export interface IncomingReceivableInput {
  repId: string;
  repName: string;
  clientName: string;
  debtAmount: number;
  overdueDays: number;
  lastPaymentDate: string;
  shipmentDate?: string;
  invoiceNumber?: string;
  period: string;
}

export async function importSalesBatch(
  uid: string,
  fileName: string,
  period: string,
  rows: IncomingSaleInput[],
  replacePeriod: boolean,
  existingSales: SaleRecord[],
  existingClients: ClientRecord[]
): Promise<{ batchId: string; savedRows: number; totalAmount: number }> {
  const batchId = makeSafeId('imp');
  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

  try {
    if (replacePeriod) {
      const toDelete = existingSales.filter((s) => s.period === period);
      for (const s of toDelete) {
        ops.push((b) => b.delete(doc(db, `users/${uid}/sales`, s.id)));
      }
    }

    const clientMap = new Map<string, ClientRecord>();
    for (const c of existingClients) {
      clientMap.set(normalizeText(c.name), c);
    }

    const touchedClients = new Map<
      string,
      { name: string; repId: string; repName: string; lastOrderDate: string; existing?: ClientRecord }
    >();

    let totalAmount = 0;
    rows.forEach((row, idx) => {
      const safeRepName = clampString(row.repName, SCHEMA_LIMITS.repNameMax) || 'Не указан';
      const safeClient = clampString(row.clientName, SCHEMA_LIMITS.clientNameMax) || 'Без названия';
      const safeGroup = clampString(row.productGroup, SCHEMA_LIMITS.productGroupMax) || 'Без группы';
      const safeAmount = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(-SCHEMA_LIMITS.maxAmount, Number(row.amount) || 0));
      const safeQty = Math.min(SCHEMA_LIMITS.maxQuantity, Math.max(-SCHEMA_LIMITS.maxQuantity, Number(row.quantity) || 0));
      const saleId = `${batchId}_s_${idx}`;
      totalAmount += safeAmount;

      ops.push((b) =>
        b.set(doc(db, `users/${uid}/sales`, saleId), {
          ownerId: uid,
          repId: row.repId,
          repName: safeRepName,
          clientName: safeClient,
          productGroup: safeGroup,
          amount: safeAmount,
          quantity: safeQty,
          date: row.date,
          period: row.period,
          weekOfMonth: getWeekOfMonth(row.date),
          importBatchId: batchId,
          createdAt: serverTimestamp(),
        })
      );

      const cKey = normalizeText(safeClient);
      const prev = touchedClients.get(cKey);
      const existing = clientMap.get(cKey);
      const bestDate = [prev?.lastOrderDate || '', existing?.lastOrderDate || '', row.date]
        .sort()
        .pop() || row.date;
      touchedClients.set(cKey, {
        name: safeClient,
        repId: row.repId,
        repName: safeRepName,
        lastOrderDate: bestDate,
        existing,
      });
    });

    touchedClients.forEach((val, cKey) => {
      if (val.existing) {
        if (
          val.lastOrderDate > val.existing.lastOrderDate ||
          val.repId !== val.existing.repId
        ) {
          ops.push((b) =>
            b.update(doc(db, `users/${uid}/clients`, val.existing!.id), {
              name: val.name,
              repId: val.repId,
              repName: val.repName,
              lastOrderDate: val.lastOrderDate,
              updatedAt: serverTimestamp(),
            })
          );
        }
      } else {
        const clientId = makeSafeId('cl', cKey);
        ops.push((b) =>
          b.set(doc(db, `users/${uid}/clients`, clientId), {
            ownerId: uid,
            name: val.name,
            repId: val.repId,
            repName: val.repName,
            lastOrderDate: val.lastOrderDate,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    });

    ops.push((b) =>
      b.set(doc(db, `users/${uid}/imports`, batchId), {
        ownerId: uid,
        fileName: clampString(fileName, SCHEMA_LIMITS.fileNameMax) || 'import.xlsx',
        importType: 'sales' as ImportType,
        period,
        rowCount: rows.length,
        totalAmount,
        createdAt: serverTimestamp(),
      })
    );

    await commitInChunks(ops);
    return { batchId, savedRows: rows.length, totalAmount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/sales`);
  }
}

export async function importReceivablesBatch(
  uid: string,
  fileName: string,
  period: string,
  rows: IncomingReceivableInput[],
  replacePeriod: boolean,
  existingReceivables: ReceivableRecord[]
): Promise<{ batchId: string; savedRows: number; totalAmount: number }> {
  const batchId = makeSafeId('imp');
  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];

  try {
    if (replacePeriod) {
      const toDelete = existingReceivables.filter((r) => r.period === period);
      for (const r of toDelete) {
        ops.push((b) => b.delete(doc(db, `users/${uid}/receivables`, r.id)));
      }
    }

    let totalAmount = 0;
    rows.forEach((row, idx) => {
      const safeDebt = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(row.debtAmount) || 0));
      const safeOverdue = Math.min(
        SCHEMA_LIMITS.maxOverdueDays,
        Math.max(0, Math.round(Number(row.overdueDays) || 0))
      );
      const safeShipmentDate =
        row.shipmentDate && SCHEMA_LIMITS.datePattern.test(row.shipmentDate)
          ? row.shipmentDate
          : '';
      const safeInvoice = clampString(row.invoiceNumber || '', SCHEMA_LIMITS.invoiceMax);
      totalAmount += safeDebt;
      const recId = `${batchId}_r_${idx}`;
      ops.push((b) =>
        b.set(doc(db, `users/${uid}/receivables`, recId), {
          ownerId: uid,
          repId: row.repId,
          repName: clampString(row.repName, SCHEMA_LIMITS.repNameMax) || 'Не указан',
          clientName: clampString(row.clientName, SCHEMA_LIMITS.clientNameMax) || 'Без названия',
          debtAmount: safeDebt,
          overdueDays: safeOverdue,
          lastPaymentDate: row.lastPaymentDate || '',
          shipmentDate: safeShipmentDate,
          invoiceNumber: safeInvoice,
          period: row.period,
          importBatchId: batchId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    });

    ops.push((b) =>
      b.set(doc(db, `users/${uid}/imports`, batchId), {
        ownerId: uid,
        fileName: clampString(fileName, SCHEMA_LIMITS.fileNameMax) || 'receivables.xlsx',
        importType: 'receivables' as ImportType,
        period,
        rowCount: rows.length,
        totalAmount,
        createdAt: serverTimestamp(),
      })
    );

    await commitInChunks(ops);
    return { batchId, savedRows: rows.length, totalAmount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/receivables`);
  }
}

export async function importPlansBatch(
  uid: string,
  fileName: string,
  period: string,
  rows: Array<{ repId: string; repName: string; amount: number }>,
  existingPlans: SalesPlan[]
): Promise<{ batchId: string; savedRows: number; totalAmount: number }> {
  const batchId = makeSafeId('imp');
  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
  const existingMap = new Map<string, SalesPlan>();
  existingPlans.forEach((p) => existingMap.set(`${p.repId}_${p.period}`, p));

  try {
    let totalAmount = 0;
    for (const row of rows) {
      const safeAmount = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(row.amount) || 0));
      const safeName = clampString(row.repName, SCHEMA_LIMITS.repNameMax);
      totalAmount += safeAmount;
      const planId = `${row.repId}_${period.replace('-', '_')}`;
      const existing = existingMap.get(`${row.repId}_${period}`);
      if (existing) {
        ops.push((b) =>
          b.update(doc(db, `users/${uid}/plans`, existing.id), {
            repName: safeName,
            amount: safeAmount,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        ops.push((b) =>
          b.set(doc(db, `users/${uid}/plans`, planId), {
            ownerId: uid,
            repId: row.repId,
            repName: safeName,
            period,
            amount: safeAmount,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    ops.push((b) =>
      b.set(doc(db, `users/${uid}/imports`, batchId), {
        ownerId: uid,
        fileName: clampString(fileName, SCHEMA_LIMITS.fileNameMax) || 'plans.xlsx',
        importType: 'plans' as ImportType,
        period,
        rowCount: rows.length,
        totalAmount,
        createdAt: serverTimestamp(),
      })
    );

    await commitInChunks(ops);
    return { batchId, savedRows: rows.length, totalAmount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/plans`);
  }
}

export async function importClientsBatch(
  uid: string,
  fileName: string,
  period: string,
  rows: Array<{ repId: string; repName: string; clientName: string; lastOrderDate: string }>,
  existingClients: ClientRecord[]
): Promise<{ batchId: string; savedRows: number }> {
  const batchId = makeSafeId('imp');
  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
  const clientMap = new Map<string, ClientRecord>();
  existingClients.forEach((c) => clientMap.set(normalizeText(c.name), c));

  try {
    rows.forEach((row) => {
      const safeName = clampString(row.clientName, SCHEMA_LIMITS.clientNameMax);
      const safeRep = clampString(row.repName, SCHEMA_LIMITS.repNameMax);
      const key = normalizeText(safeName);
      const existing = clientMap.get(key);
      if (existing) {
        ops.push((b) =>
          b.update(doc(db, `users/${uid}/clients`, existing.id), {
            name: safeName,
            repId: row.repId,
            repName: safeRep,
            lastOrderDate: row.lastOrderDate || existing.lastOrderDate,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        const clientId = makeSafeId('cl', key);
        ops.push((b) =>
          b.set(doc(db, `users/${uid}/clients`, clientId), {
            ownerId: uid,
            name: safeName,
            repId: row.repId,
            repName: safeRep,
            lastOrderDate: row.lastOrderDate || '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }
    });

    ops.push((b) =>
      b.set(doc(db, `users/${uid}/imports`, batchId), {
        ownerId: uid,
        fileName: clampString(fileName, SCHEMA_LIMITS.fileNameMax) || 'clients.xlsx',
        importType: 'clients' as ImportType,
        period,
        rowCount: rows.length,
        totalAmount: 0,
        createdAt: serverTimestamp(),
      })
    );

    await commitInChunks(ops);
    return { batchId, savedRows: rows.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/clients`);
  }
}

export async function addOrUpdateReceivable(
  uid: string,
  input: Omit<IncomingReceivableInput, 'period'> & { id?: string; period: string }
): Promise<void> {
  const id = input.id || makeSafeId('rec');
  const path = `users/${uid}/receivables/${id}`;
  try {
    const ref = doc(db, path);
    const safeShipmentDate =
      input.shipmentDate && SCHEMA_LIMITS.datePattern.test(input.shipmentDate)
        ? input.shipmentDate
        : '';
    const safeInvoice = clampString(input.invoiceNumber || '', SCHEMA_LIMITS.invoiceMax);
    if (input.id) {
      await updateDoc(ref, {
        repId: input.repId,
        repName: clampString(input.repName, SCHEMA_LIMITS.repNameMax),
        clientName: clampString(input.clientName, SCHEMA_LIMITS.clientNameMax),
        debtAmount: Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(input.debtAmount) || 0)),
        overdueDays: Math.min(
          SCHEMA_LIMITS.maxOverdueDays,
          Math.max(0, Math.round(Number(input.overdueDays) || 0))
        ),
        lastPaymentDate: input.lastPaymentDate || '',
        shipmentDate: safeShipmentDate,
        invoiceNumber: safeInvoice,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        repId: input.repId,
        repName: clampString(input.repName, SCHEMA_LIMITS.repNameMax),
        clientName: clampString(input.clientName, SCHEMA_LIMITS.clientNameMax),
        debtAmount: Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(input.debtAmount) || 0)),
        overdueDays: Math.min(
          SCHEMA_LIMITS.maxOverdueDays,
          Math.max(0, Math.round(Number(input.overdueDays) || 0))
        ),
        lastPaymentDate: input.lastPaymentDate || '',
        shipmentDate: safeShipmentDate,
        invoiceNumber: safeInvoice,
        period: input.period,
        importBatchId: 'manual',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteReceivable(uid: string, debtId: string): Promise<void> {
  const path = `users/${uid}/receivables/${debtId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteImportBatch(
  uid: string,
  batch: ImportBatch,
  sales: SaleRecord[],
  receivables: ReceivableRecord[]
): Promise<void> {
  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
  try {
    if (batch.importType === 'sales') {
      sales
        .filter((s) => s.importBatchId === batch.id)
        .forEach((s) => ops.push((b) => b.delete(doc(db, `users/${uid}/sales`, s.id))));
    } else if (batch.importType === 'receivables') {
      receivables
        .filter((r) => r.importBatchId === batch.id)
        .forEach((r) => ops.push((b) => b.delete(doc(db, `users/${uid}/receivables`, r.id))));
    }
    ops.push((b) => b.delete(doc(db, `users/${uid}/imports`, batch.id)));
    await commitInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/imports/${batch.id}`);
  }
}

export async function addClientManual(
  uid: string,
  name: string,
  repId: string,
  repName: string,
  lastOrderDate: string
): Promise<void> {
  const safeName = clampString(name, SCHEMA_LIMITS.clientNameMax);
  const id = makeSafeId('cl', normalizeText(safeName));
  const path = `users/${uid}/clients/${id}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: safeName,
      repId,
      repName: clampString(repName, SCHEMA_LIMITS.repNameMax),
      lastOrderDate: lastOrderDate || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkspaceCurrency(uid: string, currency: CurrencyCode): Promise<void> {
  await updateWorkspaceSettings(uid, { currency });
}

function safeOptionalDate(raw: string | undefined): string {
  return raw && SCHEMA_LIMITS.datePattern.test(raw) ? raw : '';
}

function safeTextField(raw: string | undefined, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

function makeHistoryEventPayload(params: {
  uid: string;
  controlId: string;
  clientName: string;
  repName: string;
  eventType: DebtHistoryEventType;
  summary: string;
  details: string;
  debtAmount: number;
  previousStatus: string;
  newStatus: string;
  promisedDate: string;
  eventDate: string;
  actorName: string;
}) {
  return {
    ownerId: params.uid,
    controlId: params.controlId,
    clientName: clampString(params.clientName, DEBT_LIMITS.clientNameMax) || 'Клиент',
    repName: clampString(params.repName, DEBT_LIMITS.repNameMax) || 'Не указан',
    eventType: params.eventType,
    summary: clampString(params.summary, DEBT_LIMITS.summaryMax) || 'Обновление карточки',
    details: safeTextField(params.details, DEBT_LIMITS.detailsMax),
    debtAmount: Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Number(params.debtAmount) || 0)),
    previousStatus: safeTextField(params.previousStatus, DEBT_LIMITS.statusMax),
    newStatus: safeTextField(params.newStatus, DEBT_LIMITS.statusMax),
    promisedDate: safeOptionalDate(params.promisedDate),
    eventDate: SCHEMA_LIMITS.datePattern.test(params.eventDate)
      ? params.eventDate
      : getTodayIsoLocal(),
    actorName: clampString(params.actorName, DEBT_LIMITS.actorNameMax) || 'Супервайзер',
    createdAt: serverTimestamp(),
  };
}

export interface DebtSyncSummary {
  createdCount: number;
  updatedCount: number;
  paidCount: number;
  brokenPromisesCount: number;
  fulfilledPromisesCount: number;
}

export async function syncDebtControlsFromReceivables(params: {
  uid: string;
  receivables: Array<{
    repId: string;
    repName: string;
    clientName: string;
    debtAmount: number;
    overdueDays: number;
    shipmentDate?: string;
    invoiceNumber?: string;
  }>;
  reps: SalesRep[];
  period: string;
  actorName: string;
  existingControls: DebtControlRecord[];
  uploadDate?: string;
  markMissingAsPaid?: boolean;
}): Promise<DebtSyncSummary> {
  const {
    uid,
    reps,
    period,
    existingControls,
    markMissingAsPaid = true,
  } = params;
  const uploadDate = safeOptionalDate(params.uploadDate) || getTodayIsoLocal();
  const safeActor = clampString(params.actorName, DEBT_LIMITS.actorNameMax) || 'Супервайзер';
  const cleanedReps = reps.filter((r) => !isExcludedRep(r.fullName));

  // Aggregate receivables per canonical client key
  const grouped = new Map<
    string,
    {
      clientKey: string;
      clientName: string;
      repId: string;
      repName: string;
      totalDebt: number;
      lastShipmentDate: string;
      invoicesCount: number;
      maxOverdueDays: number;
    }
  >();

  for (const row of params.receivables) {
    if (isExcludedRep(row.repName)) continue;
    const resolved = resolveCanonicalRep(row.repId, row.repName, cleanedReps);
    if (isExcludedRep(resolved.repName)) continue;

    const cleanClient = clampString(row.clientName, DEBT_LIMITS.clientNameMax);
    if (!cleanClient) continue;
    const clientKey = clampString(normalizeText(cleanClient), DEBT_LIMITS.clientKeyMax);
    const shipDate = safeOptionalDate(row.shipmentDate);
    const debt = Math.max(0, Number(row.debtAmount) || 0);
    const overdue = Math.max(0, Math.round(Number(row.overdueDays) || 0));

    const prev = grouped.get(clientKey);
    if (prev) {
      prev.totalDebt += debt;
      prev.invoicesCount += 1;
      if (shipDate && (!prev.lastShipmentDate || shipDate > prev.lastShipmentDate)) {
        prev.lastShipmentDate = shipDate;
      }
      if (overdue > prev.maxOverdueDays) prev.maxOverdueDays = overdue;
      // Keep canonical rep with largest debt source
      if (debt > 0) {
        prev.repId = resolved.repId;
        prev.repName = clampString(resolved.repName, DEBT_LIMITS.repNameMax) || prev.repName;
      }
    } else {
      grouped.set(clientKey, {
        clientKey,
        clientName: cleanClient,
        repId: resolved.repId,
        repName: clampString(resolved.repName, DEBT_LIMITS.repNameMax) || 'Не указан',
        totalDebt: debt,
        lastShipmentDate: shipDate,
        invoicesCount: 1,
        maxOverdueDays: overdue,
      });
    }
  }

  const existingByKey = new Map<string, DebtControlRecord>();
  existingControls.forEach((c) => existingByKey.set(c.clientKey, c));

  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
  const summary: DebtSyncSummary = {
    createdCount: 0,
    updatedCount: 0,
    paidCount: 0,
    brokenPromisesCount: 0,
    fulfilledPromisesCount: 0,
  };

  try {
    let eventIdx = 0;
    const nextEventId = () => makeSafeId('dh', `${Date.now()}_${eventIdx++}_${Math.random()}`);

    // 1) Process all clients present in the new receivables snapshot
    grouped.forEach((agg) => {
      const existing = existingByKey.get(agg.clientKey);
      const safeDebt = Math.min(SCHEMA_LIMITS.maxAmount, Math.max(0, Math.round(agg.totalDebt)));
      const safeInvoices = Math.min(DEBT_LIMITS.maxInvoices, Math.max(0, agg.invoicesCount));
      const safeOverdue = Math.min(SCHEMA_LIMITS.maxOverdueDays, Math.max(0, agg.maxOverdueDays));

      if (!existing) {
        const controlId = makeSafeId('dc', agg.clientKey);
        const initStatus: DebtStatus = safeDebt === 0 ? 'paid' : safeOverdue > 0 ? 'overdue' : 'new';
        const overdueUploadsCount = safeOverdue > 0 ? 1 : 0;

        ops.push((b) =>
          b.set(doc(db, `users/${uid}/debtControls`, controlId), {
            ownerId: uid,
            clientKey: agg.clientKey,
            clientName: agg.clientName,
            repId: agg.repId,
            repName: agg.repName,
            currentDebt: safeDebt,
            previousDebt: 0,
            lastShipmentDate: agg.lastShipmentDate,
            invoicesCount: safeInvoices,
            overdueDays: safeOverdue,
            status: initStatus,
            comment: '',
            repReply: '',
            unpaidReason: '',
            promisedPaymentDate: '',
            actualPaymentDate: safeDebt === 0 ? uploadDate : '',
            promiseBroken: false,
            promiseOverdueDays: 0,
            promiseCount: 0,
            brokenPromisesCount: 0,
            overdueUploadsCount,
            discussedInMeeting: false,
            lastDiscussedDate: '',
            lastUploadDate: uploadDate,
            lastUploadPeriod: period,
            lastUpdatedBy: safeActor,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );

        ops.push((b) =>
          b.set(
            doc(db, `users/${uid}/debtHistory`, nextEventId()),
            makeHistoryEventPayload({
              uid,
              controlId,
              clientName: agg.clientName,
              repName: agg.repName,
              eventType: 'upload',
              summary: `Загружен долг: ${safeDebt.toLocaleString('ru-RU')} тг (${safeInvoices} накл.)`,
              details: safeOverdue > 0 ? `Просрочка при загрузке: ${safeOverdue} дн.` : '',
              debtAmount: safeDebt,
              previousStatus: '',
              newStatus: initStatus,
              promisedDate: '',
              eventDate: uploadDate,
              actorName: safeActor,
            })
          )
        );
        summary.createdCount += 1;
        return;
      }

      // Existing client card: preserve ALL supervisor notes/comments/promises/meeting flags!
      const prevDebt = existing.currentDebt;
      const promiseDate = safeOptionalDate(existing.promisedPaymentDate);
      const isPromiseExpired = Boolean(promiseDate && promiseDate < uploadDate && safeDebt > 0);
      const promiseOverdueDays = isPromiseExpired
        ? Math.min(SCHEMA_LIMITS.maxOverdueDays, Math.max(1, daysBetweenIso(promiseDate, uploadDate)))
        : 0;
      const wasPromiseBroken = existing.promiseBroken;
      const nextPromiseBroken = isPromiseExpired;
      const nextBrokenCount = Math.min(
        DEBT_LIMITS.maxCount,
        existing.brokenPromisesCount + (isPromiseExpired && !wasPromiseBroken ? 1 : 0)
      );
      const nextOverdueUploadsCount = Math.min(
        DEBT_LIMITS.maxCount,
        existing.overdueUploadsCount + (safeOverdue > 0 ? 1 : 0)
      );

      let nextStatus: DebtStatus = existing.status;
      if (safeDebt === 0) {
        nextStatus = 'paid';
      } else if (existing.status === 'paid') {
        nextStatus = safeOverdue > 0 ? 'overdue' : 'new';
      } else if (isPromiseExpired && existing.status !== 'problem') {
        nextStatus = 'recheck';
      } else if (safeDebt > 0 && prevDebt > 0 && safeDebt < prevDebt && existing.status === 'promised') {
        nextStatus = 'partial';
      } else if (existing.status === 'new' && safeOverdue > 0) {
        nextStatus = 'overdue';
      }

      ops.push((b) =>
        b.update(doc(db, `users/${uid}/debtControls`, existing.id), {
          ownerId: uid,
          clientKey: existing.clientKey,
          clientName: agg.clientName,
          repId: agg.repId,
          repName: agg.repName,
          currentDebt: safeDebt,
          previousDebt: prevDebt,
          lastShipmentDate: agg.lastShipmentDate || existing.lastShipmentDate,
          invoicesCount: safeInvoices,
          overdueDays: safeOverdue,
          status: nextStatus,
          comment: safeTextField(existing.comment, DEBT_LIMITS.commentMax),
          repReply: safeTextField(existing.repReply, DEBT_LIMITS.repReplyMax),
          unpaidReason: safeTextField(existing.unpaidReason, DEBT_LIMITS.unpaidReasonMax),
          promisedPaymentDate: promiseDate,
          actualPaymentDate: safeDebt === 0 ? existing.actualPaymentDate || uploadDate : existing.actualPaymentDate,
          promiseBroken: safeDebt > 0 ? nextPromiseBroken : false,
          promiseOverdueDays: safeDebt > 0 ? promiseOverdueDays : 0,
          promiseCount: existing.promiseCount,
          brokenPromisesCount: nextBrokenCount,
          overdueUploadsCount: nextOverdueUploadsCount,
          discussedInMeeting: existing.discussedInMeeting,
          lastDiscussedDate: safeOptionalDate(existing.lastDiscussedDate),
          lastUploadDate: uploadDate,
          lastUploadPeriod: period,
          lastUpdatedBy: safeActor,
          createdAt: existing.createdAt,
          updatedAt: serverTimestamp(),
        })
      );

      ops.push((b) =>
        b.set(
          doc(db, `users/${uid}/debtHistory`, nextEventId()),
          makeHistoryEventPayload({
            uid,
            controlId: existing.id,
            clientName: agg.clientName,
            repName: agg.repName,
            eventType: 'upload',
            summary: `Обновлён долг: ${prevDebt.toLocaleString('ru-RU')} → ${safeDebt.toLocaleString('ru-RU')} тг`,
            details: `Накладных: ${safeInvoices}${safeOverdue > 0 ? ` · просрочка ${safeOverdue} дн.` : ''}`,
            debtAmount: safeDebt,
            previousStatus: existing.status,
            newStatus: nextStatus,
            promisedDate: promiseDate,
            eventDate: uploadDate,
            actorName: safeActor,
          })
        )
      );

      if (isPromiseExpired) {
        summary.brokenPromisesCount += 1;
        ops.push((b) =>
          b.set(
            doc(db, `users/${uid}/debtHistory`, nextEventId()),
            makeHistoryEventPayload({
              uid,
              controlId: existing.id,
              clientName: agg.clientName,
              repName: agg.repName,
              eventType: 'promise_broken',
              summary: `Обещание не выполнено (+${promiseOverdueDays} дн.)`,
              details: `Ожидалась оплата до ${promiseDate}, текущий долг: ${safeDebt.toLocaleString('ru-RU')} тг.`,
              debtAmount: safeDebt,
              previousStatus: existing.status,
              newStatus: nextStatus,
              promisedDate: promiseDate,
              eventDate: uploadDate,
              actorName: safeActor,
            })
          )
        );
      } else if (safeDebt === 0 && prevDebt > 0) {
        summary.paidCount += 1;
        if (promiseDate) {
          summary.fulfilledPromisesCount += 1;
        }
        ops.push((b) =>
          b.set(
            doc(db, `users/${uid}/debtHistory`, nextEventId()),
            makeHistoryEventPayload({
              uid,
              controlId: existing.id,
              clientName: agg.clientName,
              repName: agg.repName,
              eventType: promiseDate ? 'promise_fulfilled' : 'payment',
              summary: promiseDate
                ? 'Обещание выполнено — долг полностью закрыт'
                : 'Долг полностью оплачен',
              details: `Предыдущий долг: ${prevDebt.toLocaleString('ru-RU')} тг.`,
              debtAmount: 0,
              previousStatus: existing.status,
              newStatus: 'paid',
              promisedDate: promiseDate,
              eventDate: uploadDate,
              actorName: safeActor,
            })
          )
        );
      }

      summary.updatedCount += 1;
    });

    // 2) Clients missing from the new receivables upload -> auto-mark as Paid (never deleted!)
    if (markMissingAsPaid) {
      for (const existing of existingControls) {
        if (grouped.has(existing.clientKey)) continue;
        if (existing.currentDebt <= 0 && existing.status === 'paid') continue;
        const promiseDate = safeOptionalDate(existing.promisedPaymentDate);
        const hadPromise = Boolean(promiseDate);

        ops.push((b) =>
          b.update(doc(db, `users/${uid}/debtControls`, existing.id), {
            ownerId: uid,
            clientKey: existing.clientKey,
            clientName: existing.clientName,
            repId: existing.repId,
            repName: existing.repName,
            currentDebt: 0,
            previousDebt: existing.currentDebt,
            lastShipmentDate: existing.lastShipmentDate,
            invoicesCount: 0,
            overdueDays: 0,
            status: 'paid' as DebtStatus,
            comment: safeTextField(existing.comment, DEBT_LIMITS.commentMax),
            repReply: safeTextField(existing.repReply, DEBT_LIMITS.repReplyMax),
            unpaidReason: safeTextField(existing.unpaidReason, DEBT_LIMITS.unpaidReasonMax),
            promisedPaymentDate: promiseDate,
            actualPaymentDate: existing.actualPaymentDate || uploadDate,
            promiseBroken: false,
            promiseOverdueDays: 0,
            promiseCount: existing.promiseCount,
            brokenPromisesCount: existing.brokenPromisesCount,
            overdueUploadsCount: existing.overdueUploadsCount,
            discussedInMeeting: existing.discussedInMeeting,
            lastDiscussedDate: safeOptionalDate(existing.lastDiscussedDate),
            lastUploadDate: uploadDate,
            lastUploadPeriod: period,
            lastUpdatedBy: safeActor,
            createdAt: existing.createdAt,
            updatedAt: serverTimestamp(),
          })
        );

        ops.push((b) =>
          b.set(
            doc(db, `users/${uid}/debtHistory`, nextEventId()),
            makeHistoryEventPayload({
              uid,
              controlId: existing.id,
              clientName: existing.clientName,
              repName: existing.repName,
              eventType: hadPromise ? 'promise_fulfilled' : 'payment',
              summary: hadPromise
                ? 'Клиент исчез из дебиторки — обещание выполнено (Оплачено)'
                : 'Клиент исчез из дебиторки — автоматически отмечен как «Оплачено»',
              details: `Закрыт долг: ${existing.currentDebt.toLocaleString('ru-RU')} тг.`,
              debtAmount: 0,
              previousStatus: existing.status,
              newStatus: 'paid',
              promisedDate: promiseDate,
              eventDate: uploadDate,
              actorName: safeActor,
            })
          )
        );

        summary.paidCount += 1;
        if (hadPromise) summary.fulfilledPromisesCount += 1;
      }
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }
    return summary;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/debtControls`);
  }
}

export interface DebtControlPatch {
  status?: DebtStatus;
  comment?: string;
  repReply?: string;
  unpaidReason?: string;
  promisedPaymentDate?: string;
  actualPaymentDate?: string;
  discussedInMeeting?: boolean;
}

export async function updateDebtControl(params: {
  uid: string;
  existing: DebtControlRecord;
  patch: DebtControlPatch;
  actorName: string;
  todayIso?: string;
}): Promise<void> {
  const { uid, existing, patch } = params;
  const eventDate = safeOptionalDate(params.todayIso) || getTodayIsoLocal();
  const safeActor = clampString(params.actorName, DEBT_LIMITS.actorNameMax) || 'Супервайзер';

  const nextComment =
    patch.comment !== undefined
      ? safeTextField(patch.comment, DEBT_LIMITS.commentMax)
      : safeTextField(existing.comment, DEBT_LIMITS.commentMax);
  const nextRepReply =
    patch.repReply !== undefined
      ? safeTextField(patch.repReply, DEBT_LIMITS.repReplyMax)
      : safeTextField(existing.repReply, DEBT_LIMITS.repReplyMax);
  const nextUnpaidReason =
    patch.unpaidReason !== undefined
      ? safeTextField(patch.unpaidReason, DEBT_LIMITS.unpaidReasonMax)
      : safeTextField(existing.unpaidReason, DEBT_LIMITS.unpaidReasonMax);
  const nextPromisedDate =
    patch.promisedPaymentDate !== undefined
      ? safeOptionalDate(patch.promisedPaymentDate)
      : safeOptionalDate(existing.promisedPaymentDate);
  const nextActualPaymentDate =
    patch.actualPaymentDate !== undefined
      ? safeOptionalDate(patch.actualPaymentDate)
      : safeOptionalDate(existing.actualPaymentDate);
  const nextDiscussed =
    patch.discussedInMeeting !== undefined
      ? Boolean(patch.discussedInMeeting)
      : existing.discussedInMeeting;
  const nextLastDiscussed =
    patch.discussedInMeeting === true
      ? eventDate
      : safeOptionalDate(existing.lastDiscussedDate);

  let nextStatus: DebtStatus = patch.status ?? existing.status;
  // Auto-switch status to promised when user adds a promised date on a new/in_work debt
  if (
    patch.status === undefined &&
    nextPromisedDate &&
    nextPromisedDate !== existing.promisedPaymentDate &&
    (existing.status === 'new' || existing.status === 'in_work' || existing.status === 'overdue')
  ) {
    nextStatus = 'promised';
  }

  const isPromiseChanged = nextPromisedDate !== safeOptionalDate(existing.promisedPaymentDate);
  const nextPromiseCount = Math.min(
    DEBT_LIMITS.maxCount,
    existing.promiseCount + (isPromiseChanged && Boolean(nextPromisedDate) ? 1 : 0)
  );
  const isPromiseExpired = Boolean(
    nextPromisedDate && nextPromisedDate < eventDate && existing.currentDebt > 0 && nextStatus !== 'paid'
  );
  const nextPromiseOverdueDays = isPromiseExpired
    ? Math.min(SCHEMA_LIMITS.maxOverdueDays, Math.max(1, daysBetweenIso(nextPromisedDate, eventDate)))
    : 0;

  const ops: Array<(b: ReturnType<typeof writeBatch>) => void> = [];
  let eventIdx = 0;
  const nextEventId = () => makeSafeId('dh', `${Date.now()}_${eventIdx++}_${Math.random()}`);

  ops.push((b) =>
    b.update(doc(db, `users/${uid}/debtControls`, existing.id), {
      ownerId: uid,
      clientKey: existing.clientKey,
      clientName: existing.clientName,
      repId: existing.repId,
      repName: existing.repName,
      currentDebt: existing.currentDebt,
      previousDebt: existing.previousDebt,
      lastShipmentDate: existing.lastShipmentDate,
      invoicesCount: existing.invoicesCount,
      overdueDays: existing.overdueDays,
      status: nextStatus,
      comment: nextComment,
      repReply: nextRepReply,
      unpaidReason: nextUnpaidReason,
      promisedPaymentDate: nextPromisedDate,
      actualPaymentDate: nextActualPaymentDate,
      promiseBroken: isPromiseExpired,
      promiseOverdueDays: nextPromiseOverdueDays,
      promiseCount: nextPromiseCount,
      brokenPromisesCount: existing.brokenPromisesCount,
      overdueUploadsCount: existing.overdueUploadsCount,
      discussedInMeeting: nextDiscussed,
      lastDiscussedDate: nextLastDiscussed,
      lastUploadDate: safeOptionalDate(existing.lastUploadDate),
      lastUploadPeriod: existing.lastUploadPeriod,
      lastUpdatedBy: safeActor,
      createdAt: existing.createdAt,
      updatedAt: serverTimestamp(),
    })
  );

  const pushEvent = (eventType: DebtHistoryEventType, summary: string, details = '') => {
    ops.push((b) =>
      b.set(
        doc(db, `users/${uid}/debtHistory`, nextEventId()),
        makeHistoryEventPayload({
          uid,
          controlId: existing.id,
          clientName: existing.clientName,
          repName: existing.repName,
          eventType,
          summary,
          details,
          debtAmount: existing.currentDebt,
          previousStatus: existing.status,
          newStatus: nextStatus,
          promisedDate: nextPromisedDate,
          eventDate,
          actorName: safeActor,
        })
      )
    );
  };

  if (nextStatus !== existing.status) {
    pushEvent(
      'status_change',
      `Статус: «${DEBT_STATUS_META[existing.status].label}» → «${DEBT_STATUS_META[nextStatus].label}»`
    );
  }
  if (nextComment !== existing.comment && nextComment) {
    pushEvent('comment', 'Добавлен комментарий супервайзера', nextComment);
  }
  if (nextRepReply !== existing.repReply && nextRepReply) {
    pushEvent('rep_reply', 'Ответ торгового представителя', nextRepReply);
  }
  if (nextUnpaidReason !== existing.unpaidReason && nextUnpaidReason) {
    pushEvent('reason', 'Указана причина неоплаты', nextUnpaidReason);
  }
  if (isPromiseChanged && nextPromisedDate) {
    pushEvent('promise', `Обещана оплата до ${nextPromisedDate}`, `Текущий долг: ${existing.currentDebt.toLocaleString('ru-RU')} тг`);
  }
  if (nextActualPaymentDate !== existing.actualPaymentDate && nextActualPaymentDate) {
    pushEvent('payment', `Указана фактическая дата оплаты: ${nextActualPaymentDate}`);
  }
  if (patch.discussedInMeeting !== undefined && patch.discussedInMeeting !== existing.discussedInMeeting) {
    pushEvent(
      'meeting',
      patch.discussedInMeeting ? 'Обсудили на планерке' : 'Снята отметка обсуждения на планерке'
    );
  }

  try {
    await commitInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/debtControls/${existing.id}`);
  }
}
