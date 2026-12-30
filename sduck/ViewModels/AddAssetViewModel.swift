import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
class AddAssetViewModel: ObservableObject {
    @Published var searchText = ""
    @Published var searchResults: [SymbolSearchResult] = []
    @Published var selectedResult: SymbolSearchResult?
    @Published var isLoading = false
    @Published var showAlert = false
    @Published var alertMessage = ""
    
    private var modelContext: ModelContext
    private var marketDataService: MarketDataServiceProtocol
    
    init(modelContext: ModelContext, marketDataService: MarketDataServiceProtocol = MockMarketDataService()) {
        self.modelContext = modelContext
        self.marketDataService = marketDataService
    }
    
    func searchAssets() {
        guard !searchText.isEmpty else {
            searchResults = []
            return
        }
        
        isLoading = true
        
        Task {
            do {
                let results = try await marketDataService.searchSymbols(query: searchText)
                await MainActor.run {
                    self.searchResults = results
                    self.isLoading = false
                }
            } catch {
                await MainActor.run {
                    self.alertMessage = "Failed to search assets: \(error.localizedDescription)"
                    self.showAlert = true
                    self.isLoading = false
                }
            }
        }
    }
    
    func addAsset() {
        guard let result = selectedResult else {
            alertMessage = "Please select an asset to add"
            showAlert = true
            return
        }
        
        // Check if asset already exists
        let symbolToCheck = result.symbol
        let fetchDescriptor = FetchDescriptor<PortfolioAsset>(
            predicate: #Predicate { asset in
                asset.tickerSymbol == symbolToCheck
            }
        )
        
        do {
            let existingAssets = try modelContext.fetch(fetchDescriptor)
            if !existingAssets.isEmpty {
                alertMessage = "Asset \(result.symbol) is already in your portfolio"
                showAlert = true
                return
            }
        } catch {
            alertMessage = "Error checking existing assets: \(error.localizedDescription)"
            showAlert = true
            return
        }
        
        let newAsset = PortfolioAsset(
            tickerSymbol: result.symbol,
            assetName: result.name,
            assetType: result.type,
            market: result.market,
            currency: result.currency
        )
        
        modelContext.insert(newAsset)
        
        do {
            try modelContext.save()
        } catch {
            alertMessage = "Error saving asset: \(error.localizedDescription)"
            showAlert = true
        }
    }
}
