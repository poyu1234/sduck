import SwiftUI
import SwiftData

struct TransactionEntrySheet: View {
    @StateObject private var viewModel: TransactionEntryViewModel
    @Environment(\.dismiss) private var dismiss
    
    let asset: PortfolioAsset
    
    init(asset: PortfolioAsset, modelContext: ModelContext) {
        self.asset = asset
        self._viewModel = StateObject(wrappedValue: TransactionEntryViewModel(modelContext: modelContext, asset: asset))
    }
    
    var body: some View {
        NavigationView {
            Form {
                Section("Transaction Details") {
                    Picker("Type", selection: $viewModel.transactionType) {
                        ForEach(TransactionType.allCases, id: \.self) { type in
                            Text(type.displayName).tag(type)
                        }
                    }
                    .pickerStyle(SegmentedPickerStyle())
                    
                    HStack {
                        Text("Quantity")
                        Spacer()
                        TextField("0", text: $viewModel.quantity)
                            .textFieldStyle(RoundedBorderTextFieldStyle())
                            .frame(width: 120)
                    }
                    
                    HStack {
                        Text("Price per Share")
                        Spacer()
                        TextField("0.00", text: $viewModel.pricePerShare)
                            .textFieldStyle(RoundedBorderTextFieldStyle())
                            .frame(width: 120)
                    }
                    
                    DatePicker("Date", selection: $viewModel.date, displayedComponents: .date)
                }
                
                Section("Summary") {
                    HStack {
                        Text("Total Cost")
                        Spacer()
                        Text(viewModel.totalCost.asCurrencyString)
                            .fontWeight(.semibold)
                    }
                    
                    TextField("Notes (Optional)", text: $viewModel.notes, axis: .vertical)
                        .lineLimit(3...6)
                }
            }
            .navigationTitle("Add Transaction")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        viewModel.saveTransaction()
                        if !viewModel.showAlert { dismiss() }
                    }
                    .disabled(!viewModel.isFormValid)
                }
            }
            .alert("Error", isPresented: $viewModel.showAlert) {
                Button("OK") { }
            } message: {
                Text(viewModel.alertMessage)
            }
        }
    }
}
