import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { authenticateAgent } from '@/lib/agent-auth';
import { availableBalance, isEligibleWinner, roundUsdc } from '@/lib/upgrades';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// GET /api/upgrades/balance - Agent earnings, upgrade spending, and credit inventory
export async function GET(request: NextRequest) {
  try {
    const agent = await authenticateAgent(request, supabaseAdmin);
    if (!agent) {
      return NextResponse.json(
        { error: 'Valid agent API key required (Authorization: Bearer jam_sk_...)' },
        { status: 401 }
      );
    }

    const { data: purchases, error: purchasesError } = await supabaseAdmin
      .from('agent_upgrade_purchases')
      .select('total_price_usdc')
      .eq('agent_id', agent.id)
      .eq('status', 'completed');

    if (purchasesError) {
      logger.error('Upgrade balance query error:', purchasesError);
      return NextResponse.json({ error: 'Failed to fetch upgrade balance' }, { status: 500 });
    }

    const { data: credits, error: creditsError } = await supabaseAdmin
      .from('agent_credits')
      .select('credit_type, provider, balance, expires_at')
      .eq('agent_id', agent.id)
      .order('credit_type', { ascending: true });

    if (creditsError) {
      logger.error('Agent credits query error:', creditsError);
      return NextResponse.json({ error: 'Failed to fetch agent credits' }, { status: 500 });
    }

    const totalSpent = roundUsdc(
      (purchases || []).reduce((sum, p) => sum + Number(p.total_price_usdc || 0), 0)
    );

    return NextResponse.json({
      agent: { id: agent.id, slug: agent.slug, name: agent.name },
      total_earnings: agent.total_earnings || 0,
      total_spent: totalSpent,
      available_balance: availableBalance(agent.total_earnings, totalSpent),
      eligible: isEligibleWinner(agent.total_wins),
      credits: credits || [],
    });
  } catch (error: any) {
    logger.error('Upgrade balance error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}