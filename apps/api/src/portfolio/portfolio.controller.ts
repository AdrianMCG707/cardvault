import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ClerkAuthGuard } from '../auth/clerk-auth.guard';
import { ClerkUserId } from '../auth/clerk-user-id.decorator';
import { PortfolioService } from './portfolio.service';

@Controller()
@UseGuards(ClerkAuthGuard)
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('portfolio')
  getPortfolio(@ClerkUserId() clerkId: string) {
    return this.portfolio.getPortfolio(clerkId);
  }

  @Get('binders/:binderId/valuation')
  getBinderValuation(
    @ClerkUserId() clerkId: string,
    @Param('binderId') binderId: string,
  ) {
    return this.portfolio.getBinderValuation(clerkId, binderId);
  }
}
