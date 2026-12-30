import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
class PortfolioDetailViewModel: ObservableObject {
    @Published var asset: PortfolioAsset
    @Published var timeFrame: TimeFrame = .oneDay
    
    private var modelContext: ModelContext
    
    init(modelContext: ModelContext, asset: PortfolioAsset) {
        self.modelContext = modelContext
        self.asset = asset
    }
    
    func deleteTransaction(transaction: Transaction) {
        modelContext.delete(transaction)
        do {
            try modelContext.save()
        } catch {
            print("Error deleting transaction: \(error)")
        }
    }
    
    func refreshData() {
        // Placeholder for data refresh logic (e.g., fetching latest prices)
    }
}

enum TimeFrame: String, CaseIterable, Identifiable {
    case oneDay = "1D"
    case oneWeek = "1W"
    case oneMonth = "1M"
    case threeMonths = "3M"
    case oneYear = "1Y"
    case all = "All"
    
    var id: String { self.rawValue }
}
