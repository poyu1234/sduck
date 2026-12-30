import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
class TransactionEntryViewModel: ObservableObject {
    @Published var selectedAsset: PortfolioAsset?
    @Published var transactionType: TransactionType = .buy
    @Published var date: Date = Date()
    @Published var quantity: String = ""
    @Published var pricePerShare: String = ""
    @Published var fees: String = ""
    @Published var notes: String = ""
    @Published var exchangeRate: String = ""
    
    @Published var showAlert = false
    @Published var alertMessage = ""
    
    private var modelContext: ModelContext
    
    init(modelContext: ModelContext, asset: PortfolioAsset? = nil) {
        self.modelContext = modelContext
        self.selectedAsset = asset
    }
    
    var totalCost: Double {
        let quantityValue = Double(quantity) ?? 0
        let priceValue = Double(pricePerShare) ?? 0
        let feesValue = Double(fees) ?? 0
        return (quantityValue * priceValue) + feesValue
    }
    
    var isFormValid: Bool {
        !quantity.isEmpty && !pricePerShare.isEmpty && selectedAsset != nil
    }
    
    func saveTransaction() {
        guard let asset = selectedAsset,
              let quantityValue = Double(quantity),
              let priceValue = Double(pricePerShare) else {
            alertMessage = "Invalid data. Please check your inputs."
            showAlert = true
            return
        }
        
        let feesValue = Double(fees)
        let exchangeRateValue = Double(exchangeRate)
        
        let newTransaction = Transaction(
            date: date,
            transactionType: transactionType,
            quantity: quantityValue,
            pricePerShare: priceValue,
            fees: feesValue,
            notes: notes,
            exchangeRate: exchangeRateValue
        )
        
        newTransaction.asset = asset
        modelContext.insert(newTransaction)
        
        do {
            try modelContext.save()
        } catch {
            alertMessage = "Error saving transaction: \(error.localizedDescription)"
            showAlert = true
        }
    }
}
