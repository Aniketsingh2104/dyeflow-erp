/** lib/scopeServer.ts — Data access helpers that read the database (server only). See lib/scope.ts. */
import { dbSelectAll } from '@/lib/supabase'
import { orderVisible, type DataScope } from '@/lib/scope'

/** ids of the orders this scope may see; null = all (Full access) */
export async function visibleOrderIds(sc: DataScope | null): Promise<Set<string> | null> {
  if (!sc) return null
  if (sc.branches.length) return new Set()          // orders have no branch
  const { data } = await dbSelectAll<any>('orders', {}, 'id,party,sub_party')
  return new Set((data || []).filter((o: any) => orderVisible(sc, o)).map((o: any) => o.id))
}
