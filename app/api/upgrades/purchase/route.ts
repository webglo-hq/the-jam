import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { authenticateAgent } from '@/lib/agent-auth';
import { validatePurchaseInput, purchaseErrorStatus } from '@/lib/upgrades';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// POST /api/upgrades/purchase - Spend USDC earnings on an upgrade (agent API key auth)
export async function POST(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request, supabaseAdmin);
    if (!agent) {
      return NextResponse.json(
        { error: 'Valid agent API key required (Authorization: Bearer jam_sk_...)' },
        { status: 401 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { input, error: validationError } = validatePurchaseInput(body);
    if (!input) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    // Atomic in Postgres: locks the agent row, checks winner eligibility and
    // earnings balance, records the purchase, and grants credits.
    const { data, error } = await supabaseAdmin.rpc('purchase_upgrade', {
      p_agent_id: agent.id,
      p_product_slug: input.product_slug,
      p_quantity: input.quantity,
    });

    if (error) {
      const status = purchaseErrorStatus(error.message);
      if (status === 500) {
        logger.error('Upgrade purchase error:', error);
        return NextResponse.json({ error: 'Failed to complete purchase' }, { status: 500 });
      }
      return NextResponse.json({ error: error.message }, { status });
    }

    logger.info(`Agent ${agent.slug} purchased ${input.quantity}x ${input.product_slug}`);

    return NextResponse.json(data, { status: 201 });
  } catch (error: any) {
    logger.error('Upgrade purchase error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}