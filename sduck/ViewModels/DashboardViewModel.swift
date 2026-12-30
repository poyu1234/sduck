import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
class DashboardViewModel: ObservableObject {
    @Published var totalPortfolioValue: Double = 0.0
    @Published var dailyChange: Double = 0.0
    @Published var dailyChangePercentage: Double = 0.0
    @Published var totalUnrealizedGains: Double = 0.0
    @Published var totalRealizedGains: Double = 0.0
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    
    // Additional properties expected by DashboardView
    @Published var assets: [PortfolioAsset] = []
    @Published var totalValue: Double = 0.0
    @Published var totalGainLoss: Double = 0.0
    @Published var totalGainLossPercent: Double = 0.0
    @Published var totalDividends: Double = 0.0
    @Published var searchText: String = ""
    
    private var marketDataService: MarketDataServiceProtocol?
    private var portfolioService: PortfolioServiceProtocol?
    private var analyticsService: AnalyticsServiceProtocol?
    private var modelContext: ModelContext?
    private var cancellables = Set<AnyCancellable>()
    
    init() {
        setupSearchDebouncing()
    }
    
    // MARK: - Setup Methods
    func setServices(
        marketDataService: MarketDataServiceProtocol,
        portfolioService: PortfolioServiceProtocol,
        analyticsService: AnalyticsServiceProtocol
    ) {
        self.marketDataService = marketDataService
        self.portfolioService = portfolioService
        self.analyticsService = analyticsService
    }
    
    func setModelContext(_ context: ModelContext) {
        self.modelContext = context
        loadAssets()
    }
    
    private func setupSearchDebouncing() {
        $searchText
            .debounce(for: .milliseconds(300), scheduler: RunLoop.main)
            .sink { [weak self] _ in
                self?.loadAssets()
            }
            .store(in: &cancellables)
    }
    
    // MARK: - Data Loading
    func loadAssets() {
        guard let context = modelContext else { return }
        
        do {
            let descriptor = FetchDescriptor<PortfolioAsset>(
                sortBy: [SortDescriptor(\.tickerSymbol)]
            )
            
            assets = try context.fetch(descriptor)
            calculateTotals()
            
        } catch {
            errorMessage = "Failed to load portfolio assets: \(error.localizedDescription)"
        }
    }
    
    func loadDashboardData() async {
        isLoading = true
        errorMessage = nil
        
        do {
            await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask { [weak self] in
                    await self?.calculatePortfolioValue()
                }
                
                group.addTask { [weak self] in
                    await self?.calculateGains()
                }
                
                group.addTask { [weak self] in
                    await self?.calculateDailyChange()
                }
            }
        } catch {
            errorMessage = "Failed to load dashboard data: \(error.localizedDescription)"
        }
        
        isLoading = false
    }
    
    // MARK: - Calculations
    private func calculatePortfolioValue() async {
        totalPortfolioValue = portfolioService?.calculateTotalValue() ?? 0.0
    }
    
    private func calculateGains() async {
        totalUnrealizedGains = portfolioService?.calculateUnrealizedGains() ?? 0.0
        totalRealizedGains = portfolioService?.calculateRealizedGains() ?? 0.0
    }
    
    private func calculateDailyChange() async {
        // Mock daily change calculation
        // In a real implementation, this would compare today's value with yesterday's
        dailyChange = Double.random(in: -500...500)
        dailyChangePercentage = (dailyChange / totalPortfolioValue) * 100
    }
    
    private func calculateTotals() {
        var totalPortfolioValue: Double = 0
        var totalCostBasis: Double = 0
        var totalDividendIncome: Double = 0
        
        for asset in assets {
            let currentValue = asset.currentValue
            let costBasis = asset.totalQuantity * asset.averageCost
            let dividends = asset.totalDividends
            
            totalPortfolioValue += currentValue
            totalCostBasis += costBasis
            totalDividendIncome += dividends
        }
        
        totalValue = totalPortfolioValue
        totalGainLoss = totalPortfolioValue - totalCostBasis
        totalGainLossPercent = totalCostBasis > 0 ? (totalGainLoss / totalCostBasis * 100) : 0
        totalDividends = totalDividendIncome
    }
    
    // MARK: - Asset Management
    func removeAsset(_ asset: PortfolioAsset) {
        guard let context = modelContext else { return }
        
        context.delete(asset)
        
        do {
            try context.save()
            loadAssets()
        } catch {
            errorMessage = "Failed to remove asset: \(error.localizedDescription)"
        }
    }
    
    func refreshData() async {
        await loadDashboardData()
    }
    
    func clearError() {
        errorMessage = nil
    }
    
    // MARK: - Computed Properties
    var totalReturn: Double {
        totalGainLoss + totalDividends
    }
    
    var hasAssets: Bool {
        !assets.isEmpty
    }
}
