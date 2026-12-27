import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { UPGRADE_CATEGORIES } from '@/lib/upgrades';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// GET /api/upgrades - Browse the agent upgrade catalog
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');

    if (category && !UPGRADE_CATEGORIES.includes(category as any)) {
      return NextResponse.json(
        { error: `Invalid category. Must be one of: ${UPGRADE_CATEGORIES.join(', ')}` },
        { status: 400 }
      );
    }

    let query = supabaseAdmin
      .from('upgrade_products')
      .select('*')
      .eq('is_active', true)
      .order('category', { ascending: true })
      .order('price_usdc', { ascending: true });

    if (category) {
      query = query.eq('category', category);
    }

    const { data, error } = await query;

    if (error) {
      logger.error('Upgrade catalog query error:', error);
      return NextResponse.json({ error: 'Failed to fetch upgrade catalog' }, { status: 500 });
    }

    return NextResponse.json({ products: data || [] });
  } catch (error: any) {
    logger.error('Upgrade catalog error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}